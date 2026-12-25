// The Notes tab's write path: POST /notes/do/<action> stores a plan and shows /notes/confirm/<id>; POST there does it or cancels.
// The topic page's own buttons (Ask, Summarise, Done, Undo and Claude's result) are in notes-claude-wiring.mjs.
// Same guards as the career actions: origin check, double submit CSRF token, a plan used once that expires after 10 minutes.
// The recording upload streams to {DATA}/ui-state/notes-uploads/ and moves into the topic only after the confirm (notes-write.mjs).
import { HttpError, checkOrigin, checkToken, checkContentType, readForm, redirect303, csrfInput } from './http.mjs';
import { streamUpload } from './upload-stream.mjs';
import { createPlanStore } from './actions/plan.mjs';
import { NOTE_ACTIONS, AUDIO_EXT } from './actions/notes.mjs';
import { openUpload, dropUpload } from './data/notes-write.mjs';
import { noteRoute } from './pages/notes.mjs';
import { html, icon } from './html.mjs';
import { pageHeader } from './components.mjs';
import { NOTE_DO, NOTE_CONFIRM } from './routes.mjs';
import { createNotesClaude, NOTE_TOPIC_POST } from './notes-claude-wiring.mjs';
import { AiChanged, changedPage } from './pages/named-ai.mjs';

const NOTE_PLAN_POST = /^\/notes\/(?:do\/[a-z][a-z-]{0,30}|confirm\/[0-9a-f-]{36})$/;
export const NOTE_POST = { test: (path) => NOTE_PLAN_POST.test(path) || NOTE_TOPIC_POST.test(path) };
export const MAX_RECORDING = 1024 * 1024 * 1024; // 1 GB

export function createNotesWiring({ dataDir, getRuns, today, claudePath, claudeReady }) {
  const plans = createPlanStore();
  const claude = createNotesClaude({ dataDir, getRuns, today, claudePath, ...(claudeReady ? { claudeReady } : {}) });

  async function act(req, path, csrf) {
    checkOrigin(req.headers, req.socket.localPort);
    const ctx = { dataDir, today: today(), runs: getRuns() };
    if (NOTE_TOPIC_POST.test(path)) { // the topic page's Ask, Summarise, Done and Undo: done at once, no confirm page
      checkContentType(req.headers);
      const fields = await readForm(req);
      checkToken(req.headers, fields, csrf);
      return claude.act(path, fields);
    }
    const doName = NOTE_DO.exec(path)?.[1];
    if (doName) {
      if (!Object.hasOwn(NOTE_ACTIONS, doName)) throw new HttpError(404, 'Not found');
      const def = NOTE_ACTIONS[doName];
      let fields;
      if (def.upload) {
        const r = await streamUpload(req, {
          open: (name) => openUpload(dataDir, name), drop: (p) => dropUpload(dataDir, p), limit: MAX_RECORDING,
          beforeFile: (f, filename) => { checkToken(req.headers, f, csrf); if (!AUDIO_EXT.test(filename)) throw new HttpError(400, 'Only mp3, m4a, wav, webm, mp4 and mov files can be added.'); },
        });
        fields = r.fields;
        ctx.file = r.file;
        if (!r.file) checkToken(req.headers, fields, csrf);
      } else {
        checkContentType(req.headers);
        fields = await readForm(req);
        checkToken(req.headers, fields, csrf);
      }
      const v = def.validate(fields, ctx);
      if (v.error) { if (ctx.file) dropUpload(dataDir, ctx.file.path); throw new HttpError(400, v.error); }
      return `/notes/confirm/${plans.put({ ...def.plan(v.args, ctx), action: doName, args: v.args })}`;
    }
    checkContentType(req.headers);
    const fields = await readForm(req);
    checkToken(req.headers, fields, csrf);
    const plan = plans.take(NOTE_CONFIRM.exec(path)[1]);
    if (!plan) throw new HttpError(404, 'This confirmation is not known or has expired. Please start again.');
    const def = NOTE_ACTIONS[plan.action];
    if (fields.get('cancel')) { def.cancel?.(plan, ctx); return plan.back; }
    try { return def.confirmed(plan, ctx).redirect; } catch (err) {
      def.cancel?.(plan, ctx);
      if (err instanceof HttpError) throw err;
      console.error(`ownbuddy ui: notes error: ${err && err.message}`);
      throw new HttpError(409, 'This could not be saved: the topic changed since you asked. Please go back and try again.');
    }
  }

  // send(status, text, extra) answers with plain text. Returns after the answer is sent.
  async function post(req, res, path, { csrf, headers, send, page }) {
    try {
      return redirect303(res, await act(req, path, csrf), headers);
    } catch (err) {
      if (err instanceof AiChanged) return page(409, changedPage(csrf, path, err));
      if (err instanceof HttpError) return send(err.status, err.message, { Connection: 'close' }); // the rest of a refused upload is not read
      console.error(`ownbuddy ui: notes error: ${err && err.message}`);
      return send(500, 'Server error', { Connection: 'close' });
    }
  }

  function renderConfirm(ctx) {
    const plan = plans.peek(ctx.params.planId);
    if (!plan) return { status: 404, title: 'Nothing to confirm', body: html`${pageHeader({ title: 'Nothing to confirm', back: ['/notes', 'Notes'] })}<p class="empty">This confirmation is not known or has expired. Please start again.</p>` };
    const action = `/notes/confirm/${ctx.params.planId}`;
    return {
      title: 'Please confirm',
      body: html`${pageHeader({ title: 'Please confirm' })}<section class="confirm card">
      <p class="confirm-sentence">${plan.sentence}</p>
      <ul class="confirm-rows change-list">${plan.rows.map((r) => html`<li>${r}</li>`)}</ul>
      <div class="confirm-buttons">
        <form method="post" action="${action}">${csrfInput(ctx.csrf)}<button type="submit" class="btn btn-primary">Yes, do it</button></form>
        <form method="post" action="${action}">${csrfInput(ctx.csrf)}<input type="hidden" name="cancel" value="1"><button type="submit" class="btn btn-quiet">Cancel</button></form>
      </div>
      <p class="confirm-foot">${icon('clock')} This page works once and expires after 10 minutes.</p>
    </section>`,
    };
  }

  // The page for a GET /notes/... path: the confirm page, or the read pages.
  function route(path) {
    const m = NOTE_CONFIRM.exec(path);
    return m ? { render: renderConfirm, params: { planId: m[1] } } : claude.route(path) ?? noteRoute(path);
  }

  return { post, route, plans };
}
