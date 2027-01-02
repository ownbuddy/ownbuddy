// The Tasks write path and pages. POST /tasks/ask starts a run through the Ask router; POST /tasks/<cancel|retry|skip|apply>/<run id>
// acts on one task; claude is "Use Claude this time". GET /tasks lists them; GET /tasks/confirm/<run id> is the page of a
// spoken or typed reminder or interview (say.mjs draws it, say-save.mjs saves it).
// Same guards as the other write routes: origin check, double submit CSRF token, form body only.
import { scoreNeeds, NEED_PAGE } from '../data/score-ready.mjs';
import { paginate } from '../list.mjs';
import { askedRoute } from '../pages/asked-card.mjs';
import { HttpError, checkOrigin, checkToken, checkContentType, readForm, redirect303, csrfInput, one } from '../http.mjs';
import { html } from '../html.mjs';
import { pageHeader, emptyState } from '../components.mjs';
import { labelOf } from '../shell.mjs';
import { createSay, choicesOf } from './say.mjs';
import { createSayApply } from './say-save.mjs';
import { confirmHref } from '../pages/say-check.mjs';
import { offPage } from '../pages/module-off.mjs';
import { readModules, isOn } from '../modules.mjs';
import { takeLinks } from '../data/say-values.mjs';
import { RUN_ID } from '../routes.mjs';
import { routeAsk, askHref, groupTasks, trayCount, needsYou, tabOf, createDecisions, ASK_ROUTES, shown, DRAFT_KINDS } from './tasks.mjs';
import { claudeMayTake } from '../pages/codex-failed.mjs';
import { fillHref } from '../data/fill-forms.mjs';
import { withQuery } from '../speak-wiring.mjs';
import { RUN_KINDS } from '../run/run-kinds/index.mjs';
import { confirmAgain } from '../actions/set-up.mjs';
import { taskCard, resultHref } from '../pages/task-card.mjs';
import { withAnswer } from '../pages/ask-back.mjs';
import { pager } from '../html.mjs';
import { createAiReady } from '../run/ai-ready.mjs';
import { createMorningSchedule } from '../today/schedule.mjs';
import { KIND as MORNING } from '../today/today.mjs';
import { aiOfRun, onlyClaude } from '../ai-words.mjs';
import { AiChanged, checkNamed, changedPage } from '../pages/named-ai.mjs';
import { logWords } from '../phone/request.mjs';

export const TASKS_POST = new RegExp(`^/tasks/(?:ask|today|(cancel|retry|skip|apply|answer|claude)/(${RUN_ID}))$`);
export const TASK_CONFIRM = new RegExp(`^/tasks/confirm/(${RUN_ID})$`);

// createTasksWiring({ dataDir, stateDir, getRuns, today, claudePath?, claudeReady?, ... }). claudeReady is for tests. The last
// four serve the one press of a draft: now (the clock), getStack (the actions), getCalendar, modules, scriptReads.
export function createTasksWiring({ dataDir, stateDir, getRuns, today, claudePath, plans, claudeReady, now, getStack, getCalendar, modules = () => readModules(dataDir), scriptReads }) {
  const ready = createAiReady({ dataDir, getRuns, claudePath, claudeReady });
  const decisions = createDecisions(stateDir);
  const morning = createMorningSchedule({ dataDir, getRuns });
  const say = createSay({ dataDir, today, now, decisions, getRuns, modules, ready });
  const saver = createSayApply({ dataDir, today, now, decisions, getRuns, say, getStack, getCalendar, scriptReads });

  // Claude asked back, or the app did. One of the app's own answers is just a day in the address; anything else is the
  // same job again, with the question and the answer.
  function answer(run, fields) {
    const runs = getRuns();
    const id = run.id;
    if (!DRAFT_KINDS.includes(run.kind)) throw new HttpError(409, 'This task has no question.');
    if (run.kind === 'interview-draft' && choicesOf(fields).as === 'reminder' && !say.remindersOn()) return { page: offPage('reminders') };
    const view = say.view(run, choicesOf(fields));
    if (view.type !== 'question') throw new HttpError(409, 'This task has no question.');
    const said = String(one(fields, 'answer') ?? '').trim().slice(0, 500);
    if (!said) return `/tasks/confirm/${id}`;
    const known = view.dated.find((c) => c.label === said);
    if (known) return confirmHref(id, { ...view.keep, day: known.date });
    checkNamed(runs, fields, run.kind, run.params, { from: { after: id }, back: `/tasks/confirm/${id}` });
    if (!ready(run.kind, run.params, { after: id })) return run.kind === 'reminder-draft' ? '/reminders?ask=claude' : confirmHref(id, { ...view.keep, by: 'hand' });
    // A question asked before links were taken out: they come out of its words now, before anything reaches the AI.
    let { text, links } = run.params ?? {};
    let { ask } = view.asked;
    if (!Array.isArray(links)) {
      ({ text, links } = takeLinks(text));
      ({ text: ask, links } = takeLinks(ask, links));
    }
    const typed = takeLinks(said, links);
    const params = say.sent({ ...run.params, text: '' }); // a run from before has no moment of sending
    const s = runs.start(run.kind, {
      ...run.params, text: withAnswer(text, ask, typed.text), links: typed.links,
      at: run.params?.at ?? params.at, asked: (run.params?.asked ?? 0) + 1,
    }, { after: id });
    if (!s.ok) throw new HttpError(400, s.error);
    decisions.set(id, 'answered');
    return confirmHref(s.run.id, view.keep); // the job, "as a reminder" and the like were chosen already
  }

  async function act(req, path, csrf) {
    checkOrigin(req);
    checkContentType(req.headers);
    const fields = await readForm(req);
    checkToken(req, fields, csrf);
    const runs = getRuns();
    const m = TASKS_POST.exec(path);
    if (path === '/tasks/today') { // Refresh now on Home: the morning task, run now through the tray (no Claude, nothing to confirm)
      const s = runs.start(MORNING, {});
      if (!s.ok) throw new HttpError(400, s.error);
      return '/#today';
    }
    if (!m[1]) {
      // Links come out before the words are cut to length, so a link is never cut in half.
      const { text, links } = takeLinks(one(fields, 'text'));
      const r = routeAsk({ tab: one(fields, 'tab'), preset: one(fields, 'preset'), text, n: one(fields, 'n') });
      if (r.error) return askHref(r.href, r.error === 'pick-tab' ? 'pick' : 'empty');
      if (r.kind === 'interview-draft' && !say.careerOn()) return { page: offPage('career') };
      const params = { ...r.params, ...say.sent({ text: '' }), text: r.params.text, links };
      checkNamed(runs, fields, r.kind, params, { back: r.href });
      // A draft is started also when Claude is not set up: the run stops before any program starts, and its page keeps
      // the words. For Codex, ready() says why not and throws.
      if (!ready(r.kind, params) && !DRAFT_KINDS.includes(r.kind)) return askHref(r.href, 'claude');
      const s = runs.start(r.kind, params);
      if (!s.ok) throw new HttpError(400, s.error);
      return DRAFT_KINDS.includes(r.kind) ? `/tasks/confirm/${s.run.id}` : `/tasks?tab=${tabOf({ kind: r.kind })}`;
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
    const draft = DRAFT_KINDS.includes(run.kind);
    if (verb === 'apply') { // only drafts are applied here; other proposals keep their own confirm page
      if (!draft) throw new HttpError(409, 'This task has nothing to add.');
      return saver.apply({ csrf }, run, fields);
    }
    // A draft that failed can still be filled in by hand, so it can be cancelled too.
    const open = draft ? !decisions.all()[id] && !saver.busy(id) && !['queued', 'running'].includes(run.status) : needsYou(run, decisions.all());
    if (!open) throw new HttpError(409, 'This task does not need you any more.');
    if (verb === 'skip') { decisions.set(id, 'skipped'); return home(run); }
    return answer(run, fields);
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
      const out = await act(req, path, csrf);
      if (typeof out === 'string') return redirect303(res, out, headers);
      return out.to ? redirect303(res, out.to, headers) : page(out.status ?? 200, out.page);
    } catch (err) {
      if (err instanceof AiChanged) return page(409, changedPage(csrf, path, err));
      if (err instanceof HttpError) return send(err.status, err.message);
      console.error(`ownbuddy ui: tasks error: ${logWords(err)}`);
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

  function renderConfirm(ctx) {
    const run = getRuns().get(ctx.params.runId);
    if (run && DRAFT_KINDS.includes(run.kind)) return say.render(ctx, run);
    return { status: 404, title: 'Nothing to confirm', body: html`${pageHeader({ title: 'Nothing to confirm', back: ['/tasks', 'Tasks'] })}<p class="empty">This task has nothing waiting for you.</p>` };
  }

  function route(path) {
    if (path === '/tasks') return { render: renderList, params: {} };
    if (askedRoute(path)) return askedRoute(path);
    const m = TASK_CONFIRM.exec(path);
    return m ? { render: renderConfirm, params: { runId: m[1] } } : null;
  }

  const count = () => { try { return trayCount(getRuns().list(), decisions.all()); } catch { return 0; } };
  const otherAi = () => { try { return getRuns().list().some((r) => !!r.ai && r.ai !== 'claude'); } catch { return false; } }; // a run of another AI: the runs are then not all Claude's
  return { post, route, count, otherAi, decisions, saidPage: say.saidPage, begin: morning.begin, close: morning.close };
}
