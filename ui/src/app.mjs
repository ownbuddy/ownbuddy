// createApp(opts) returns a request handler for node:http. GET and HEAD for pages; POST only on the write routes (career, notes, tasks, reminders and letters).
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readText } from './files.mjs';
import { loadStatics, loadShipped, PHONE_HEADERS } from './statics.mjs';
import { problemPage, wantsPage } from './pages/problem.mjs';
import { readModules, isOn } from './modules.mjs';
import { PAGES } from './pages-map.mjs';
import { createJobs } from './jobs-wiring.mjs'; import { createCare } from './care-wiring.mjs'; import { createHealthWiring } from './health-wiring.mjs';
import { offPage } from './pages/module-off.mjs'; import { readLook } from './look/look.mjs'; import { pagesFor, detailFor } from './look/pages.mjs';
import { marking, unmarked } from './look/theirs.mjs'; import { appLine } from './look/words.mjs'; import { html, tooBigNote } from './html.mjs'; import { reportHref } from './page-type.mjs';
import { layout, setMenuBadge, moduleOf, selfAddress } from './shell.mjs';
import { localToday } from './dates.mjs';
import { parseProjectMap } from './project-map.mjs';
import { worksAlways, rememberClaudeRun, clearSetupCheck } from './getting-ready-wiring.mjs';
import { render as careerApplication } from './pages/career-application.mjs';
import { render as careerCsv } from './pages/career-csv.mjs';
import { render as careerApply } from './pages/career-apply.mjs';
import { render as careerPdf } from './pages/career-pdf.mjs';
import { createScriptReads } from './data/script-reads.mjs';
import { syncChatOfRun } from './data/assistant-chats.mjs';
import { createLettersWiring, LETTER_POST } from './letters-wiring.mjs';
import { createCareerClaude, CAREER_CLAUDE_POST } from './career-claude-wiring.mjs'; import { createReportWiring } from './report-wiring.mjs';
import { createExpensesWiring } from './expenses-wiring.mjs';
import { render as confirmPage } from './pages/confirm.mjs';
import { render as careerActions } from './pages/career-actions.mjs';
import { render as careerRun } from './pages/career-run.mjs';
import { render as careerCvStudio } from './pages/career-cv-studio.mjs';
import { render as careerCoverDraft } from './pages/career-cover-draft.mjs';
import { render as careerDocumentPdf } from './pages/career-document-pdf.mjs';
import { render as careerAssistant } from './pages/career-assistant.mjs';
import { createOneClickWiring, ONE_CLICK_ROUTE } from './one-click-wiring.mjs'; import { createMacApp } from './mac-app-wiring.mjs';
import { createRuns } from './run/runs.mjs'; import { createHold } from './run/hold.mjs';
import { jobSearchDirOf } from './run/scripts.mjs';
import { createActionStack, DRAFT_NAMES } from './actions/registry.mjs';
import { HttpError, newToken, csrfCookie, checkOrigin, checkToken, redirect303 } from './http.mjs';
import { readRequestBody } from './multipart.mjs';
import {
  DETAIL, APPLY, PDF_ROUTE, CV_STUDIO, COVER_DRAFT, RUN_ROUTE, DOC_PDF, CHAT_ROUTE, DRAFT_ROUTE, CONFIRM, ACTION_LOG, DO_ROUTE, CSV_ROUTE,
  PDF_CSP, SAFE_PDF_NAME, SAFE_CSV_NAME, DESIGN_ONE, DESIGN_FILE, HEADERS,
} from './routes.mjs';
import { phoneOf, tokenFor, fromPhone, logWords } from './phone/request.mjs'; import { createPhoneAccess } from './phone/door.mjs'; import { createPhoneWiring } from './phone/wiring.mjs';
import { render as phoneSettings } from './phone/settings-page.mjs';
import { createNotesWiring, NOTE_POST } from './notes-wiring.mjs';
import { createTasksWiring, TASKS_POST } from './tasks/wiring.mjs'; import { createAlerts } from './tasks/alerts.mjs';
import { createRemindersWiring, REMINDER_POST } from './reminders-wiring.mjs'; import { createSpeakWiring } from './speak-wiring.mjs'; import { createPeopleWiring } from './people-wiring.mjs'; import { createStudyWiring } from './study-wiring.mjs';
import { render as careerDesignOne } from './pages/career-design-one.mjs';
import { createDesignService } from './data/design.mjs'; import { createCalendarWiring } from './calendar-wiring.mjs'; import { createSignIn } from './run/signin.mjs'; import { REGISTRY } from './run/providers/index.mjs'; import { onThisMac } from './run/copilot-address.mjs'; import { serveDesignFile, sameSite } from './design-serve.mjs';

const UIDIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function createApp(opts = {}) {
  if (!opts.dataDir || !opts.rootDir) throw new Error('ownbuddy ui: createApp needs dataDir and rootDir');
  const rootDir = resolve(opts.rootDir);
  const dataDir = resolve(opts.dataDir);
  // The founder's private project/ folder. A friend's copy has none: no Project tab, /project is not found.
  const projectDir = resolve(opts.projectDir ?? join(rootDir, 'project'));
  const hasProject = () => existsSync(projectDir);
  const scriptReads = opts.scriptReads || createScriptReads({ rootDir, dataDir }), clock = opts.now ?? (opts.today ? undefined : Date.now); // clock: the calendar's time of day; a test day alone means 00:00
  const staticDir = opts.staticDir ? resolve(opts.staticDir) : join(UIDIR, 'static'); // staticDir is for tests only
  const statics = loadStatics(staticDir);
  const designs = opts.designs || createDesignService({ dataDir, rootDir, shipped: loadShipped(staticDir), run: opts.designRun }); // opts.designRun: tests only (a fake of the script)

  // One random token per server run: the double submit CSRF token. With no actions given every action is unknown (404).
  const csrf = opts.csrfToken || newToken();
  // By default the fixed action registry and an in-memory plan store are used; the state folder is {DATA}/ui-state.
  // The runs manager (long jobs). Its count shows in the Career menu while something is active.
  const runs = opts.runs || createRuns({
    stateDir: join(dataDir, 'ui-state'), jobSearchDir: jobSearchDirOf(rootDir), dataDir,
    onChange: ({ active }) => setMenuBadge('/career/runs', active),
    ...opts.runsOptions, // tests only: a fake Claude program, kinds, lanes
    onSettled: (r) => { syncChatOfRun(join(dataDir, 'ui-state'), runs, r); rememberClaudeRun(dataDir, r, (id, name) => runs.readFile(id, name), signIn); if (r.cli === 'setup') { scriptReads.clear?.(); clearSetupCheck(rootDir, dataDir); } wiring.onSettled(r); alerts.onSettled(r); care.onSettled(r); hold.onSettled(r); }, // an assistant chat is saved when a turn ends, never on a page read
  });
  const stack = opts.actions || opts.confirmPlan ? null
    : createActionStack({ dataDir, rootDir, now: opts.now, onConfirmed: () => { scriptReads.clear?.(); clearSetupCheck(rootDir, dataDir); } });
  const notesWiring = createNotesWiring({ dataDir, getRuns: () => runs, today: () => opts.today || localToday(), claudePath: opts.runsOptions?.claudePath, claudeReady: opts.claudeReady });
  const remindersWiring = createRemindersWiring({ dataDir, today: () => opts.today || localToday() }), lettersWiring = createLettersWiring({ dataDir, getRuns: () => runs, today: () => opts.today || localToday(), claudePath: opts.runsOptions?.claudePath, claudeReady: opts.claudeReady }), tasksWiring = createTasksWiring({ dataDir, plans: stack?.plans, now: clock, scriptReads, getStack: () => stack, getCalendar: () => calendarWiring, modules: () => modulesNow(), stateDir: join(dataDir, 'ui-state'), getRuns: () => runs, today: () => opts.today || localToday(), claudePath: opts.runsOptions?.claudePath, claudeReady: opts.claudeReady }), careerClaude = createCareerClaude({ dataDir, getRuns: () => runs, today: () => opts.today || localToday(), claudePath: opts.runsOptions?.claudePath, claudeReady: opts.claudeReady });
  const speakWiring = createSpeakWiring({ dataDir, getRuns: () => runs, modules: () => modulesNow(), claudePath: opts.runsOptions?.claudePath, ...(opts.claudeReady ? { claudeReady: opts.claudeReady } : {}) });
  const peopleWiring = createPeopleWiring({ dataDir, getRuns: () => runs, today: () => opts.today || localToday(), modules: () => modulesNow(), claudePath: opts.runsOptions?.claudePath, ...(opts.claudeReady ? { claudeReady: opts.claudeReady } : {}) });
  const lifeOpts = { dataDir, getRuns: () => runs, today: () => opts.today || localToday(), modules: () => modulesNow(), claudePath: opts.runsOptions?.claudePath, ...(opts.claudeReady ? { claudeReady: opts.claudeReady } : {}) }, studyWiring = createStudyWiring(lifeOpts), expensesWiring = createExpensesWiring({ ...lifeOpts, rootDir, ...(opts.fetchRates ? { fetchRates: opts.fetchRates } : {}) }), calendarWiring = createCalendarWiring({ ...lifeOpts, now: clock, scriptReads });
  const alerts = opts.alerts ?? createAlerts({ dataDir, decisions: () => tasksWiring.decisions.all() }), reportWiring = createReportWiring({ rootDir, system: opts.reportSystem }), jobs = createJobs({ rootDir, dataDir, getRuns: () => runs, options: opts.jobs }), care = createCare({ rootDir, dataDir, getRuns: () => runs, getHold: () => hold, relaunch: opts.relaunch, disks: opts.disks }), health = createHealthWiring({ rootDir, dataDir, modules: () => modulesNow(), jobs, care, registry: opts.runsOptions?.registry, claudePath: opts.runsOptions?.claudePath, options: opts.health }); // opts.relaunch, opts.health, opts.jobs, opts.reportSystem: tests only // Mac alerts when a task settles
  const signIn = createSignIn({ stateDir: join(dataDir, 'ui-state'), dataDir, jobSearchDir: jobSearchDirOf(rootDir), getRuns: () => runs, claudePath: opts.runsOptions?.claudePath, copilot: opts.runsOptions?.providers?.copilot ?? (opts.runsOptions?.registry ?? REGISTRY).copilot, codex: opts.runsOptions?.providers?.codex ?? (opts.runsOptions?.registry ?? REGISTRY).codex, timeoutMs: opts.signInTimeoutMs }), hold = createHold({ dataDir, rootDir, getRuns: () => runs, care, signIn });
  const wiring = createOneClickWiring({ dataDir, rootDir, getRuns: () => runs, appendLog: stack?.state?.appendLog, notify: (text, key) => alerts.notify?.(key, text) });
  const actions = opts.actions || stack?.actions || {}; const drafts = opts.drafts || stack?.drafts || null; // POST /career/draft/<name> handlers (tests may pass their own)
  const confirmPlan = opts.confirmPlan || stack?.confirmPlan || null, macApp = createMacApp({ rootDir, dataDir, getRuns: () => runs, options: opts.macApp }); // opts.macApp: tests only

  // Read once per request. Tests may pass an object; null or missing reads {DATA}/ui-state/settings.json.
  const modulesNow = () => opts.modules ?? readModules(dataDir), lookNow = () => opts.look ?? readLook(dataDir); // tests may ask for either look

  function send(req, res, status, type, body, extra = {}) {
    if (wantsPage(req, status, type)) return page(req, res, status, '/problem', problemPage(status, String(body), req.url), modulesNow(), extra);
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(marking.getStore() ? unmarked(body) : body, 'utf8'); // no mark ever leaves
    res.writeHead(status, {
      ...(phoneOf(req) ? PHONE_HEADERS : HEADERS), ...extra,
      'Content-Type': type,
      'Content-Length': buf.length,
    });
    res.end(req.method === 'HEAD' ? undefined : buf);
  }

  function page(req, res, status, path, result, modules, extra = {}) { const { title, body, place, lights, refresh } = tasksWiring.saidPage(req.url, result); // ?said=<run id>: the green line after a save
    send(req, res, status, 'text/html; charset=utf-8', layout({ title, body, path, place, lights, refresh, hasProject: hasProject(), modules, tasks: tasksWiring.count(), otherAi: tasksWiring.otherAi(), today: typeof opts.today === 'string' ? opts.today : localToday(), look: lookNow(), self: selfAddress(req.method, req.url), phone: phoneOf(req) && { ...phoneOf(req), url: req.url } }).__html,
      { ...extra, 'Set-Cookie': csrfCookie(req, csrf) });
  }

  // POST on /career/do/<action> and /career/confirm/<planId>. Every refusal happens before any action code runs.
  async function handlePost(req, res, path, query) {
    const text = 'text/plain; charset=utf-8';
    try {
      checkOrigin(req);
      const { params, files } = await readRequestBody(req, path); // urlencoded, or multipart on the upload route only
      checkToken(req, params, csrf);
      if (phoneOf(req) && phoneOf(req).refused(req, res, params)) return; // phone: what the form asks for
      // With the Job hunt tab off every career action is refused with the normal "is turned off" page; only modules-set may run, so it can be turned on again.
      if (!worksAlways(path, stack?.plans)) { const mods = modulesNow(); if (!isOn(mods, 'career')) return page(req, res, 200, path, offPage('career'), mods); }
      const ctx = { dataDir, rootDir, port: req.socket.localPort, today: opts.today || localToday(), query, fields: params, files, state: stack?.state ?? null, runs, designs, signIn, oneClick: wiring.oneClick, paste: wiring.paste, look: lookNow(), jobs, care, hold, health };
      const doMatch = DO_ROUTE.exec(path);
      const draftMatch = DRAFT_ROUTE.exec(path); ctx.macApp = macApp.view(req); ctx.phone = Boolean(phoneOf(req));
      let r = null;
      if (draftMatch) {
        // Draft route: UI bookkeeping inside the state folder only. Fixed names, no confirmation page.
        const name = draftMatch[1];
        const handler = DRAFT_NAMES.includes(name) && drafts && Object.hasOwn(drafts, name) ? drafts[name] : null;
        if (!handler) return send(req, res, 404, text, 'Not found');
        r = await handler(ctx);
      } else if (doMatch) {
        if (!Object.hasOwn(actions, doMatch[1])) return send(req, res, 404, text, 'Not found');
        r = await actions[doMatch[1]](ctx);
      } else if (confirmPlan) {
        r = await confirmPlan({ ...ctx, planId: CONFIRM.exec(path)[1] });
      }
      if (!r || !r.redirect) return send(req, res, 404, text, 'Not found');
      return redirect303(res, r.redirect, HEADERS);
    } catch (err) {
      if (err instanceof HttpError) {
        const extra = err.status === 413 && !err.keepOpen ? { Connection: 'close' } : {};
        return send(req, res, err.status, text, appLine(err.message), extra); // a refusal, in the look's own words
      }
      console.error(`ownbuddy ui: action error: ${logWords(err)}`);
      return send(req, res, 500, text, 'Server error');
    }
  }

  async function handler(req, res) {
    try {
      if (!started && !hold.on()) { started = true; fromPhone.exit(() => marking.exit(() => { wiring.begin(); tasksWiring.begin(); care.begin(); })); }
      // The timers live while the app's own server does, never the phone door: that one closes when phone access is turned off.
      if (!hooked && !phoneOf(req)) { hooked = true; req.socket.server?.once('close', () => { wiring.close(); tasksWiring.close(); care.close(); signIn.cancel(); phones?.close(); }); }
      const host = String(req.headers.host ?? '');
      const m = /^(?:\[([^\]]+)\]|([^:]*))(?::\d+)?$/.exec(host);
      const hostname = m ? (m[1] ?? m[2]).toLowerCase() : '';
      if (!phoneOf(req) && hostname !== 'localhost' && hostname !== '127.0.0.1') { // a phone's Host was checked by the door
        return send(req, res, 403, 'text/plain; charset=utf-8', 'Forbidden');
      }
      const target = (req.url || '/').split('#')[0];
      const q = target.indexOf('?'); let path = q < 0 ? target : target.slice(0, q);
      const query = new URLSearchParams(q < 0 ? '' : target.slice(q + 1));
      if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
      // "Remove" and "Turn off" of phone access work even then.
      if (req.method === 'POST' && hold.on() && path !== '/career/do/restore-stop' && path !== '/settings/iphone/off' && path !== '/settings/iphone/remove') return send(req, res, 409, ...hold.refusal(path), { Connection: 'close' }); // a backup is being put back
      if (path === '/tasks/count' && req.method === 'GET' && !phoneOf(req)) alerts.pageSeen?.(); // only a visible page asks (tasks-live.js): no Mac alert then
      if (path === '/tasks/count' && (req.method === 'GET' || req.method === 'HEAD')) return send(req, res, 200, 'application/json; charset=utf-8', JSON.stringify({ n: tasksWiring.count() }), { 'Cache-Control': 'no-store' }); // the live header badge (tasks-live.js)

      if (req.method === 'POST' && (DO_ROUTE.test(path) || CONFIRM.test(path) || DRAFT_ROUTE.test(path))) {
        return await handlePost(req, res, path, query);
      }
      const token = tokenFor(req, csrf); // what the forms of this answer carry
      const life = { csrf: token, phone: Boolean(phoneOf(req)), inApp: macApp.view(req).inApp, headers: HEADERS, send: (status, type, text, extra) => send(req, res, status, type, text, extra), page: (status, result) => page(req, res, status, path, result, modulesNow()) };
      for (const w of [phoneWiring, care, reportWiring, speakWiring, peopleWiring, studyWiring, expensesWiring, calendarWiring, macApp]) if (await w.handle(req, res, path, life)) return;
      if (req.method === 'POST' && NOTE_POST.test(path)) {
        if (!isOn(modulesNow(), 'notes')) return page(req, res, 200, path, offPage('notes'), modulesNow());
        return await notesWiring.post(req, res, path, { csrf: token, headers: HEADERS, send: (status, text, extra) => send(req, res, status, 'text/plain; charset=utf-8', text, extra), page: (status, result) => page(req, res, status, path, result, modulesNow()) });
      }
      const poster = req.method !== 'POST' ? null : TASKS_POST.test(path) ? tasksWiring : REMINDER_POST.test(path) ? remindersWiring : LETTER_POST.test(path) ? lettersWiring : CAREER_CLAUDE_POST.test(path) ? careerClaude : null, gate = poster === remindersWiring ? 'reminders' : poster === lettersWiring ? 'letters' : poster === careerClaude ? 'career' : '';
      if (gate && !isOn(modulesNow(), gate)) return page(req, res, 200, path, offPage(gate), modulesNow());
      if (poster) return await poster.post(req, res, path, { csrf: token, headers: HEADERS, send: (status, text, extra) => send(req, res, status, 'text/plain; charset=utf-8', text, extra), page: (status, result) => page(req, res, status, path, result, modulesNow()) });
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return send(req, res, 405, 'text/plain; charset=utf-8', 'Method not allowed', { Allow: 'GET, HEAD' });
      }

      if (path === '/favicon.ico') { res.writeHead(204, HEADERS); return res.end(); }
      if (Object.hasOwn(statics, path)) {
        const [type, body] = statics[path];
        return send(req, res, 200, type, body);
      }
      const modules = modulesNow();
      const pdf = PDF_ROUTE.exec(path);
      if ((pdf || path === CSV_ROUTE) && !isOn(modules, moduleOf(path))) return page(req, res, 200, path, offPage(moduleOf(path)), modules);
      if (pdf || path === CSV_ROUTE) {
        const ctx = { dataDir, rootDir, today: opts.today || localToday(), query, params: pdf ? { num: Number(pdf[1]), kind: pdf[2], download: !!pdf[3] } : {} };
        let r;
        try { r = await (pdf ? careerPdf : careerCsv)(ctx); } catch (err) {
          console.error(`ownbuddy ui: file error: ${logWords(err)}`);
          return send(req, res, 500, 'text/plain; charset=utf-8', 'Server error');
        }
        if (!r || r.status !== 200) return send(req, res, r && r.status === 500 ? 500 : 404, 'text/plain; charset=utf-8', 'Not found');
        if (pdf) {
          const name = SAFE_PDF_NAME.test(r.filename ?? '') ? r.filename : 'document.pdf';
          return send(req, res, 200, 'application/pdf', r.body, {
            'Content-Disposition': `${pdf[3] ? 'attachment' : 'inline'}; filename="${name}"`, 'Content-Security-Policy': PDF_CSP,
          });
        }
        const name = SAFE_CSV_NAME.test(r.filename ?? '') ? r.filename : 'my-jobs.csv';
        return send(req, res, 200, 'text/csv; charset=utf-8', r.body, {
          'Content-Disposition': `attachment; filename="${name}"`,
        });
      }
      const designFile = DESIGN_FILE.exec(path);
      if (designFile) {
        if (!isOn(modules, 'career')) return page(req, res, 200, path, offPage('career'), modules);
        const r = await serveDesignFile({ req, query, name: designFile[1], file: designFile[2], service: designs });
        return send(req, res, r.status, r.type, r.body, r.extra);
      }
      const detail = DETAIL.exec(path); const designOne = DESIGN_ONE.exec(path);
      const apply = APPLY.exec(path);
      const confirm = CONFIRM.exec(path);
      const log = ACTION_LOG.exec(path);
      const studio = CV_STUDIO.exec(path);
      const cover = COVER_DRAFT.exec(path);
      const runPage = RUN_ROUTE.exec(path);
      const docPdf = DOC_PDF.exec(path);
      const chat = CHAT_ROUTE.exec(path);
      const oneClickJob = ONE_CLICK_ROUTE.exec(path), task = tasksWiring.route(path), note = !task && notesWiring.route(path), reminder = isOn(modules, 'reminders') && remindersWiring.route(path), wired = lettersWiring.route(path) || careerClaude.route(path) || peopleWiring.route(path) || studyWiring.route(path) || expensesWiring.route(path) || wiring.route(path);
      const look = lookNow(), pages = pagesFor(look, PAGES), render = path === '/settings' && phoneOf(req) ? phoneSettings : Object.hasOwn(pages, path) && (path !== '/project' || hasProject()) && (!path.startsWith('/sign-in/codex') || signIn.hasCodex) && (!path.startsWith('/sign-in/copilot') || signIn.hasCopilot) ? pages[path]
        : detail ? detailFor(look, careerApplication) : designOne ? careerDesignOne : apply ? careerApply : confirm ? confirmPage : log ? careerActions
          : studio ? careerCvStudio : cover ? careerCoverDraft : runPage ? careerRun : docPdf ? careerDocumentPdf : chat ? careerAssistant : oneClickJob ? wiring.page : note ? note.render : task ? task.render : reminder ? reminder.render : wired ? wired.render : null;
      if (render && !worksAlways(path, stack?.plans) && !isOn(modules, moduleOf(path))) return page(req, res, 200, path, offPage(moduleOf(path)), modules);
      if (render) {
        const ctx = {
          phone: phoneOf(req), phones, modules, look, jobs, care, health, dataDir, rootDir, projectDir, hasProject: hasProject(), scriptReads,
          usageRoot: opts.usageRoot ?? null, // only the real server sets it (Claude usage meter); tests never do
          today: opts.today || localToday(), now: clock,
          map: parseProjectMap(readText(join(projectDir, 'PROJECT-MAP.md')) ?? ''),
          query,
          params: detail ? { num: Number(detail[1]) } : designOne ? { name: designOne[1] } : apply ? { num: Number(apply[1]) } : confirm ? { planId: confirm[1] } : log ? { logId: log[1] }
            : studio ? { num: Number(studio[1]) } : cover ? { num: Number(cover[1]) } : runPage ? { runId: runPage[1] } : docPdf ? { docId: docPdf[1] } : chat ? { chatId: chat[1] } : oneClickJob ? { id: oneClickJob[1] } : note ? note.params : task ? task.params : reminder ? reminder.params : wired ? wired.params : {},
          readFacts: opts.gettingReadyFacts, claudeFind: opts.claudeFind, // tests only: the facts the checklist shows, and where Claude is looked for
          csrf: token, runs, designs, signIn, local: onThisMac(req), sameSite: designOne ? sameSite(req) : true, oneClick: wiring.oneClick, paste: wiring.paste, plans: stack?.plans ?? null, state: stack?.state ?? null, macApp: macApp.view(req),
        };
        let result;
        try {
          result = await render(ctx);
        } catch (err) {
          let note;
          let status = 200; // a too-big file is a normal case; a coding error is a real fault
          if (err && err.code === 'OWNBUDDY_TOO_BIG') note = tooBigNote(err.file);
          else {
            status = 500;
            console.error(`ownbuddy ui: page error: ${logWords(err)}`);
            note = html`<p class="note">Please reload or check the files it reads.</p><p><a class="btn btn-secondary" href="${reportHref(path)}">Report a problem</a></p>`;
          }
          result = { status, title: 'Something went wrong', body: html`<h1>This page could not be built</h1>${note}` };
        }
        if (result.file) { // a page module may answer with a file: { type, body, filename, download }
          const f = result.file;
          const name = SAFE_PDF_NAME.test(f.filename ?? '') ? f.filename : 'document.pdf';
          return send(req, res, 200, 'application/pdf', f.body, {
            'Content-Disposition': `${f.download ? 'attachment' : 'inline'}; filename="${name}"`, 'Content-Security-Policy': PDF_CSP,
          });
        }
        return page(req, res, result.status ?? 200, path, result, modules);
      }
      return page(req, res, 404, '', {
        title: 'Not found',
        body: html`<h1>Page not found</h1><p class="empty">There is no page here. Use the menu above.</p>`,
      }, modules);
    } catch {
      send(req, res, 500, 'text/plain; charset=utf-8', 'Server error');
    }
  }
  const phoneWiring = createPhoneWiring({ phones: () => phones, now: opts.phone?.now });
  // In the new look, what a person or Claude wrote is marked while the answer is drawn (look/theirs.mjs).
  const marked = hold.wrap((req, res) => (lookNow() === 'route' ? marking.run(true, handler, req, res) : handler(req, res)));
  let started = false, hooked = false;
  // The phone door. With no connection (Windows and Linux) there is none. opts.phone: { connection, now, limits, firstPort, every }.
  const phones = opts.phone?.connection ? createPhoneAccess({
    ...opts.phone, dataDir, staticDir, statics, handle: marked, restoring: () => hold.on(), connected: () => alerts.phoneConnected?.(),
    runKind: (id) => runs.get(id)?.kind ?? null, plan: (id) => stack?.plans.peek(id) ?? null,
  }) : null;
  marked.phone = phones?.handle ?? null; marked.phones = phones;
  marked.close = () => { wiring.close(); care.close(); signIn.cancel(); phones?.close(); }; marked.care = care; // clears the one click timer and any open sign in; care: tests only
  return marked;
}
