// The Tasks write path and pages. POST /tasks/ask starts a run through the Ask router; POST /tasks/<cancel|retry|skip|apply>/<run id>
// acts on one task; claude is "Use Claude this time". GET /tasks lists them; GET /tasks/confirm/<run id> is the yes page of a reminder draft.
// Same guards as the other write routes: origin check, double submit CSRF token, form body only.
import { scoreNeeds, NEED_PAGE } from '../data/score-ready.mjs';
import { wordsOf } from '../data/asks.mjs';
import { youAsked } from '../pages/you-asked.mjs';
import { paginate } from '../list.mjs';
import { askedRoute } from '../pages/asked-card.mjs';
import { HttpError, checkOrigin, checkToken, checkContentType, readForm, redirect303, csrfInput, one } from '../http.mjs';
import { html, icon } from '../html.mjs';
import { pageHeader, emptyState } from '../components.mjs';
import { labelOf } from '../shell.mjs';
import { change, addTo } from '../data/reminders-book.mjs';
import { parseDraft } from '../run/run-kinds/reminder-draft.mjs';
import { RUN_ID } from '../routes.mjs';
import { routeAsk, groupTasks, trayCount, needsYou, tabOf, createDecisions, ASK_ROUTES, shown } from './tasks.mjs';
import { failedBox, claudeMayTake } from '../pages/codex-failed.mjs';
import { fillHref } from '../data/fill-forms.mjs';
import { withQuery } from '../speak-wiring.mjs';
import { RUN_KINDS } from '../run/run-kinds/index.mjs';
import { confirmAgain } from '../actions/set-up.mjs';
import { taskCard, resultHref } from '../pages/task-card.mjs';
import { askBack, parseAsk, withAnswer } from '../pages/ask-back.mjs';
import { raw, pager } from '../html.mjs';
import { createAiReady } from '../run/ai-ready.mjs';
import { createMorningSchedule } from '../today/schedule.mjs';
import { KIND as MORNING } from '../today/today.mjs';
import { aiOfRun, onlyClaude, writtenBy } from '../ai-words.mjs';
import { AiChanged, checkNamed, changedPage } from '../pages/named-ai.mjs';

export const TASKS_POST = new RegExp(`^/tasks/(?:ask|today|(cancel|retry|skip|apply|answer|claude)/(${RUN_ID}))$`);
export const TASK_CONFIRM = new RegExp(`^/tasks/confirm/(${RUN_ID})$`);

// createTasksWiring({ dataDir, stateDir, getRuns, today, claudePath?, claudeReady? }). claudeReady is for tests.
export function createTasksWiring({ dataDir, stateDir, getRuns, today, claudePath, plans, claudeReady }) {
  const ready = createAiReady({ dataDir, getRuns, claudePath, claudeReady });
  const decisions = createDecisions(stateDir);
  const morning = createMorningSchedule({ dataDir, getRuns });
  const draftOf = (id) => { const t = getRuns().readFile(id, 'draft.json'); const d = t ? parseDraft(t) : null; return d && !d.error && !d.ask ? d : null; };
  const askOf = (id) => { try { return parseAsk(JSON.parse(getRuns().readFile(id, 'ask.json') || 'null')); } catch { return null; } };

  async function act(req, path, csrf) {
    checkOrigin(req.headers, req.socket.localPort);
    checkContentType(req.headers);
    const fields = await readForm(req);
    checkToken(req.headers, fields, csrf);
    const runs = getRuns();
    const m = TASKS_POST.exec(path);
    if (path === '/tasks/today') { // Refresh now on Home: the morning task, run now through the tray (no Claude, nothing to confirm)
      const s = runs.start(MORNING, {});
      if (!s.ok) throw new HttpError(400, s.error);
      return '/#today';
    }
    if (!m[1]) {
      const r = routeAsk({ tab: one(fields, 'tab'), preset: one(fields, 'preset'), text: one(fields, 'text') });
      if (r.error) return `${r.href}?ask=${r.error === 'pick-tab' ? 'pick' : 'empty'}`;
      checkNamed(runs, fields, r.kind, r.params, { back: r.href });
      if (!ready(r.kind, r.params)) return `${r.href}?ask=claude`; // no task is made
      const s = runs.start(r.kind, r.params);
      if (!s.ok) throw new HttpError(400, s.error);
      return r.kind === 'reminder-draft' ? `/tasks/confirm/${s.run.id}` : `/tasks?tab=${tabOf({ kind: r.kind })}`;
    }
    const [, verb, id] = m;
    const run = runs.get(id);
    if (!run) throw new HttpError(404, 'This task is not known.');
    const home = (r) => (one(fields, 'stay') === '1' ? resultHref(r) : '/tasks'); // stay: pressed on the page of the task itself
    if (verb === 'cancel') { runs.cancel(id); return home(run); }
    if (verb === 'retry') {
      if (!['failed', 'interrupted', 'cancelled'].includes(run.status)) throw new HttpError(409, 'This task is not finished yet.');
      const need = run.kind === 'evaluate' ? scoreNeeds(dataDir) : '';
      if (need) return NEED_PAGE[need]; // the CV is asked for, not a second failed run
      if (RUN_KINDS[run.kind]?.confirmOnly) { // a set-up step: the confirm page again, never a silent start
        const page = confirmAgain(run.kind, plans);
        if (!page) throw new HttpError(409, 'Please start this again from its own page.');
        return page;
      }
      checkNamed(runs, fields, run.kind, run.params, { from: { after: run.id }, back: '/tasks' });
      const s = runs.start(run.kind, run.params, { after: run.id });
      if (!s.ok) throw new HttpError(400, s.error);
      return home(s.run);
    }
    if (verb === 'claude') return withClaude(run);
    if (!needsYou(run, decisions.all())) throw new HttpError(409, 'This task does not need you any more.');
    if (verb === 'skip') { decisions.set(id, 'skipped'); return '/tasks'; }
    if (verb === 'answer') { // Claude asked back: the same job again, with the question and the answer
      const q = run.kind === 'reminder-draft' ? askOf(id) : null;
      const answer = String(one(fields, 'answer') ?? '').trim();
      if (!q) throw new HttpError(409, 'This task has no question.');
      if (!answer) return `/tasks/confirm/${id}`;
      if ((run.params?.asked ?? 0) >= 3) throw new HttpError(409, `${aiOfRun(run).Name} asked three times already. Please add the reminder yourself on the Reminders page.`);
      checkNamed(runs, fields, run.kind, run.params, { from: { after: run.id }, back: `/tasks/confirm/${id}` });
      if (!ready(run.kind, run.params, { after: run.id })) return '/reminders?ask=claude';
      const s = runs.start(run.kind, { text: withAnswer(run.params?.text, q.ask, answer), asked: (run.params?.asked ?? 0) + 1 }, { after: run.id });
      if (!s.ok) throw new HttpError(400, s.error);
      decisions.set(id, 'answered');
      return `/tasks/confirm/${s.run.id}`;
    }
    // apply: only reminder drafts are applied here; other proposals keep their own confirm page.
    const d = run.kind === 'reminder-draft' ? draftOf(id) : null;
    if (!d) throw new HttpError(409, 'This task has nothing to add.');
    decisions.set(id, 'applied'); // first, so a second click cannot add it twice
    change(dataDir, today(), (b) => addTo(b, today(), { due: d.due, what: d.what, repeat: d.repeat, source: `Asked ${aiOfRun(run).name}`, module: 'reminders' }));
    return '/reminders';
  }

  // "Use Claude this time": this one task once more, with Claude. The saved choice stays; a follow-up stays with Claude.
  function withClaude(run) {
    const runs = getRuns();
    const key = `${run.id}:claude`; // the run it started: a second press goes there
    const before = runs.get(decisions.all()[key]);
    if (before) return runHref(before);
    if (!claudeMayTake(run) || decisions.all()[run.id]) throw new HttpError(409, 'This task cannot be started with Claude.');
    if (!ready(run.kind, run.params, { ai: 'claude' })) return '/getting-ready';
    const s = runs.start(run.kind, run.params, { ai: 'claude' });
    if (!s.ok) throw new HttpError(400, s.error);
    decisions.set(key, s.run.id);
    return runHref(s.run);
  }
  const runHref = (r) => {
    if (r.kind === 'form-fill') return withQuery(fillHref(r.params), 'fill', r.id);
    return r.kind === 'notes-summary' ? `/notes/${r.params.topic}` : resultHref(r);
  };

  async function post(req, res, path, { csrf, headers, send, page }) {
    try {
      return redirect303(res, await act(req, path, csrf), headers);
    } catch (err) {
      if (err instanceof AiChanged) return page(409, changedPage(csrf, path, err));
      if (err instanceof HttpError) return send(err.status, err.message);
      console.error(`ownbuddy ui: tasks error: ${err && err.message}`);
      return send(500, 'Server error');
    }
  }

  const stepsOf = (runs, r) => (r.status === 'running' ? runs.events(r.id, 40).filter((e) => e.type === 'text' && e.text).map((e) => String(e.text).split('\n')[0].slice(0, 120)) : []);

  function renderList(ctx) {
    const runs = getRuns();
    const all = shown(runs.list());
    const dec = decisions.all();
    const tab = Object.hasOwn(ASK_ROUTES, ctx.query?.get('tab') ?? '') || ['career', 'notes', 'letters', 'people', 'learn', 'expenses'].includes(ctx.query?.get('tab')) ? ctx.query.get('tab') : '';
    const g = groupTasks(all, dec, { today: ctx.today ?? today(), tab });
    const tabs = ['', 'reminders', 'letters', 'notes', 'people', 'learn', 'expenses', 'career'];
    const count = (t) => all.filter((r) => !t || tabOf(r) === t).length;
    const chip = (t) => html`<a href="/tasks${t ? `?tab=${t}` : ''}"${t === tab ? html` aria-current="page"` : ''}>${t ? labelOf(t) : 'All'} <span class="utab-count">${count(t)}</span></a>`;
    const card = (r) => taskCard(r, { csrf: ctx.csrf, runs, signIn: ctx.signIn, decisions: dec, steps: stepsOf(runs, r), hint: runs.hint(r.id) });
    const part = (title, list) => (list.length ? html`<h2 class="group-title">${title} (${list.length})</h2><div class="task-list">${list.map(card)}</div>` : '');
    const info = paginate(g.earlier, Number.parseInt(ctx.query?.get('page') ?? '1', 10), 50); // every earlier task, a page at a time
    const none = !g.needs.length && !g.working.length && !g.today.length && !g.earlier.length;
    const said = ctx.query?.get('ask') === 'pick' ? html`<p class="notice notice-info" role="note">Pick a tab first.</p>` : '';
    return {
      title: 'Tasks',
      body: html`${pageHeader({ title: 'Tasks', sub: `What ${onlyClaude(ctx, [...g.needs, ...g.working]) ? 'Claude' : 'the AI'} is doing for you, and what waits for your yes.` })}${said}
<nav class="utabs" aria-label="Filter by tab">${tabs.map(chip)}</nav>
${none ? emptyState({ title: 'No tasks yet.', text: `Ask ${onlyClaude(ctx) ? 'Claude' : 'for help'} from any tab.`, href: '/reminders', label: 'Go to Reminders' })
    : html`${part('Needs you', g.needs)}${part('Working', g.working)}${part('Done today', g.today)}${info.total ? html`<h2 class="group-title">Earlier (${info.total})</h2><div class="task-list">${info.items.map(card)}</div>${info.total > info.size ? pager(info, ctx.query, '/tasks') : ''}` : ''}`}`,
    };
  }

  function overReminder(run, decision, back) {
    const d = draftOf(run.id);
    const said = { applied: 'Added to your reminders.', skipped: 'You did not add it.', answered: `You answered ${aiOfRun(run).name}’s question.` }[decision] ?? 'Nothing is waiting here.';
    return { title: 'Reminder question', body: html`${pageHeader({ title: 'Reminder question', back })}<section class="card">${youAsked(wordsOf(run))}${askOf(run.id) ? html`<p class="private">${aiOfRun(run).Name} asked: ${askOf(run.id).ask}</p>` : ''}<p>${said}</p>${d ? html`<p class="private">${d.what}, ${d.due}</p>` : ''}</section>` };
  }

  function renderConfirm(ctx) {
    const id = ctx.params.runId;
    const run = getRuns().get(id);
    const back = ['/tasks', 'Tasks'];
    const mine = run && run.kind === 'reminder-draft';
    const ai = aiOfRun(run ?? {});
    if (mine && (run.status === 'queued' || run.status === 'running')) {
      return { title: `${ai.Name} is working on it`, body: html`${raw('<meta http-equiv="refresh" content="2">')}${pageHeader({ title: `${ai.Name} is working on it`, back })}<section class="card" role="status"><p>“${String(run.params?.text ?? '').split('\n')[0]}”</p><p class="note">This page updates by itself. You can leave it: the result waits under Tasks.</p>
<form method="post" action="/tasks/cancel/${id}">${csrfInput(ctx.csrf)}<button type="submit" class="btn btn-quiet">Stop</button></form></section>` };
    }
    const q = mine && needsYou(run, decisions.all()) ? askOf(id) : null;
    if (q) {
      return { title: `${ai.Name} asks`, body: html`${pageHeader({ title: 'Add a reminder', back })}${askBack(ctx, { ...q, ai, action: `/tasks/answer/${id}`, said: String(run.params?.text ?? '').split('\n')[0], cancel: [`/tasks/skip/${id}`, 'Cancel'] })}` };
    }
    const d = mine && needsYou(run, decisions.all()) ? draftOf(id) : null;
    if (mine && run.status === 'done' && !d) return overReminder(run, decisions.all()[id], back);
    if (mine && run.status !== 'done' && !d) return { title: `${ai.Name} could not do it`, body: html`${pageHeader({ title: `${ai.Name} could not do it`, back })}${youAsked(wordsOf(run))}${failedBox(ctx, run, html`<div class="notice notice-danger" role="alert">${run.error || 'This task did not finish.'}</div>`, { retry: true })}<p><a class="btn btn-secondary" href="/reminders">Back to Reminders</a></p>` };
    if (!d) return { status: 404, title: 'Nothing to confirm', body: html`${pageHeader({ title: 'Nothing to confirm', back })}<p class="empty">This task has nothing waiting for you.</p>` };
    return {
      title: 'Please confirm',
      body: html`${pageHeader({ title: 'Please confirm', back })}<section class="confirm card">
<p class="confirm-sentence">Add this reminder to your list?</p>${youAsked(wordsOf(run))}
<ul class="confirm-rows change-list"><li>What: ${d.what}</li><li>Due: ${d.due}</li><li>Repeats: ${d.repeat === 'none' ? 'no' : d.repeat}</li></ul>
<div class="confirm-buttons">
<form method="post" action="/tasks/apply/${id}">${csrfInput(ctx.csrf)}<button type="submit" class="btn btn-primary">Yes, add it</button></form>
<form method="post" action="/tasks/skip/${id}">${csrfInput(ctx.csrf)}<button type="submit" class="btn btn-quiet">Skip</button></form>
</div>
<p class="confirm-foot">${icon('clock')} Nothing changes until you click Yes.</p>${writtenBy(ai)}
</section>`,
    };
  }

  function route(path) {
    if (path === '/tasks') return { render: renderList, params: {} };
    if (askedRoute(path)) return askedRoute(path);
    const m = TASK_CONFIRM.exec(path);
    return m ? { render: renderConfirm, params: { runId: m[1] } } : null;
  }

  const count = () => { try { return trayCount(getRuns().list(), decisions.all()); } catch { return 0; } };
  const otherAi = () => { try { return getRuns().list().some((r) => !!r.ai && r.ai !== 'claude'); } catch { return false; } }; // a run of another AI: the runs are then not all Claude's
  return { post, route, count, otherAi, decisions, begin: morning.begin, close: morning.close };
}
