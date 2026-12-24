#!/usr/bin/env node
/**
 * apply-helper.mjs — form helper for the web UI. It fills application forms and never submits them.
 *
 * Usage:
 *   node apply-helper.mjs read  --url <https url> --out <file>
 *   node apply-helper.mjs fill  --url <https url> --answers <file> [--cv <pdf>] [--cover <pdf>] --out <file>
 *   node apply-helper.mjs drive --url <https url> --answers <file> [--cv <pdf>] [--cover <pdf>] --out <file>
 *   node apply-helper.mjs drive --url <https url> --out <file> --login-wait --form-out <file> --approved-file <file>
 *
 * read is headless. fill and drive open a visible Chrome window, type the answers, then wait until
 * the window is closed. No submit, send or apply control is ever clicked; password fields are skipped.
 * --out and --answers must be inside $OWNBUDDY_DATA_DIR/ui-state, and --cv and --cover must each be a .pdf inside
 * $OWNBUDDY_DATA_DIR/career/output, when that variable is set.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, realpathSync, chmodSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { isMainModule } from './lib/is-main-module.mjs';
import { cleanUrl, hostOf, hostMismatch } from './lib/apply-helper/url-guard.mjs';

const USAGE = [
  'Usage:',
  '  node apply-helper.mjs read  --url <https url> --out <file>',
  '  node apply-helper.mjs fill  --url <https url> --answers <file> [--cv <pdf>] [--cover <pdf>] [--expect-host <host>] --out <file>',
  '  node apply-helper.mjs drive --url <https url> --answers <file> [--cv <pdf>] [--cover <pdf>] [--expect-host <host>] --out <file>',
  '  node apply-helper.mjs drive --url <https url> --out <file> --login-wait --form-out <file> --approved-file <file>',
  '  (--expect-host: before typing anything, and on every later step, the page host must be this host, else the run stops with code host-changed.)',
  '  (--login-wait: the person signs in in the window; the helper waits for the form, writes --form-out,',
  '   then waits for --approved-file (answers, host, CV and cover paths) newer than that form. It never types a password.)',
  'Fills forms only. Never submits.',
].join('\n');

export const MAX_STEPS = 16;
const NEXT_RX = /^(next|continue|next step|weiter|continuer|siguiente|continuar|volgende|save (and|&) continue)$/i;

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { out[a.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true; } else out._.push(a);
  }
  return out;
}

function inside(file, root) {
  const base = realpathSync(root);
  const f = resolve(file);
  const real = existsSync(f) ? realpathSync(f) : resolve(realpathSync(dirname(f)), f.split(sep).pop());
  return real === base || real.startsWith(base + sep);
}

// LIFE_OPS_DATA_DIR is the earlier name; it never counts while tests run.
const dataVar = () => process.env.OWNBUDDY_DATA_DIR || (process.env.NODE_TEST_CONTEXT ? '' : process.env.LIFE_OPS_DATA_DIR);

function checkPaths(args) {
  const data = dataVar();
  if (!data) return;
  const stateDir = resolve(data, 'ui-state');
  mkdirSync(stateDir, { recursive: true });
  for (const k of ['out', 'answers', 'form-out', 'approved-file']) {
    if (typeof args[k] === 'string' && !inside(args[k], stateDir)) throw new Error(`--${k} must be inside the UI state folder`);
  }
  for (const k of ['cv', 'cover']) if (typeof args[k] === 'string') checkPdf(args[k], k);
}

// A CV or cover PDF must be a .pdf inside the career output folder (when the data folder is known). Used for the flags and for approved.json.
function checkPdf(file, kind) {
  const data = dataVar();
  if (data) {
    const outputDir = resolve(data, 'career', 'output');
    if (!existsSync(outputDir) || !inside(file, outputDir) || !/\.pdf$/i.test(file)) throw new Error(`--${kind} must be a .pdf file inside the career output folder of the data folder`);
  }
  return resolve(file);
}

function readAnswers(file) {
  if (typeof file !== 'string') return {};
  const j = JSON.parse(readFileSync(file, 'utf8'));
  return j && typeof j === 'object' && !Array.isArray(j) ? (j.answers && typeof j.answers === 'object' ? j.answers : j) : {};
}

const writeOut = (file, data) => {
  if (typeof file !== 'string') { console.log(JSON.stringify(data)); return; }
  mkdirSync(dirname(resolve(file)), { recursive: true });
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  chmodSync(file, 0o600); // a file that already existed keeps its old mode otherwise
};

const plainError = (e) => String(e instanceof Error ? e.message : e).split('\n')[0].slice(0, 300);

async function waitForClose(browser, page, context) {
  if (process.env.APPLY_HELPER_NO_WAIT === '1') return;
  await new Promise((done) => {
    browser.on('disconnected', done);
    page.on('close', () => { if (context.pages().length === 0) done(); });
    for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { browser.close().catch(() => {}).finally(done); });
  });
}

async function run(cmd, args) {
  const { openSession, readPage, readGuardState } = await import('./lib/apply-helper/session.mjs');
  const { fillFields } = await import('./lib/apply-helper/fill.mjs');
  const { verifyFill, multiStepInfo, classifyEmpty } = await import('./lib/apply-helper/diagnose.mjs');
  const { safeClick, allowSignInSubmits, lockSubmits, releaseSubmits } = await import('./lib/apply-helper/guard.mjs');
  const { loginWallBlock } = await import('./lib/apply-helper/login-wait.mjs');
  const { driveStop, headingsOf } = await import('./lib/apply-helper/drive-guard.mjs');
  const loginWait = cmd === 'drive' && args['login-wait'] === true;
  let answers = cmd === 'read' || loginWait ? {} : readAnswers(args.answers);
  // In login mode the files and answers come only from the approved file, never from --cv, --cover or --answers.
  let cvPath = !loginWait && typeof args.cv === 'string' ? resolve(args.cv) : '';
  let coverPath = !loginWait && typeof args.cover === 'string' ? resolve(args.cover) : '';
  const s = await openSession(args.url, { headed: cmd !== 'read' });
  let expectHost = typeof args['expect-host'] === 'string' ? (hostOf(args['expect-host']) || args['expect-host'].trim().toLowerCase()) : '';
  const result = { ok: true, command: cmd, url: cleanUrl(args.url), host: hostOf(args.url), steps: [], blockedRequests: s.blocked, notes: [] };
  // The real page address, without query or fragment, goes into every file the helper writes.
  const stamp = () => { const u = cleanUrl(s.page.isClosed() ? args.url : s.page.url()); result.url = u; result.host = hostOf(u); };
  const wrongHost = () => {
    if (cmd === 'read' || !expectHost) return false;
    const m = hostMismatch(s.page.url(), expectHost);
    if (!m) return false;
    stamp();
    Object.assign(result, { ok: false, code: 'host-changed', host: m.host, error: 'The page moved to a different website than the one expected, so the helper typed nothing more. Open the form again from the employer\'s own page.' });
    return true;
  };
  try {
    if (s.status) { stamp(); result.ok = false; result.error = s.status.message; writeOut(args.out, result); return 1; }
    if (loginWait) {
      const { loginTimes, waitForFields, waitForApproved } = await import('./lib/apply-helper/login-wait.mjs');
      const { extractForm } = await import('./lib/apply-helper/extract.mjs');
      const times = loginTimes();
      for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { s.browser.close().catch(() => {}); });
      console.log('Sign in in the open window. The helper waits and never types a password.');
      // The person may press the site's own sign-in button (a real click on a sign-in form); the application form stays protected.
      await allowSignInSubmits(s.context);
      const w = await waitForFields(s.page, extractForm, times);
      await lockSubmits(s.context).catch(() => {});
      if (!w.ok) { stamp(); result.ok = false; result.error = w.reason; writeOut(args.out, result); return 1; }
      const since = Date.now();
      const { form, notes } = await readPage(s.page, { openForm: false });
      writeOut(args['form-out'], { ok: true, command: 'read', url: form.url, host: form.host, title: form.title, fields: form.fields, skipped: form.skipped, steps: [{ step: 1, fields: form.fields.length }], notes: notes.map((n) => n.message), blockedRequests: s.blocked });
      // Typing starts only when the check page's approval file appears in this window's own run folder.
      const a = await waitForApproved(s.page, resolve(args['approved-file']), since, times, checkPdf);
      if (!a.ok) { stamp(); result.ok = false; result.error = a.reason; writeOut(args.out, result); return 1; }
      ({ answers, cvPath, coverPath } = a.approved);
      expectHost = hostOf(a.approved.host) || a.approved.host; // the approved site is checked before typing and on every later step
    }
    const maxSteps = cmd === 'drive' ? MAX_STEPS : 1;
    for (let step = 1; step <= maxSteps; step++) {
      const { form, notes } = await readPage(s.page, { first: step === 1, openForm: step === 1 && !loginWait });
      result.notes.push(...notes.map((n) => n.message));
      if (step === 1) Object.assign(result, { title: form.title, fields: form.fields, skipped: form.skipped });
      if (step === 1 && cmd === 'read' && form.fields.length === 0) {
        const b = await classifyEmpty(s.page, args.url).catch(() => null);
        if (b) result.block = { code: b.code, message: b.message };
      } else if (step === 1 && cmd === 'read') {
        const b = loginWallBlock(form);
        if (b) result.block = b;
      }
      if (cmd !== 'read' && wrongHost()) { writeOut(args.out, result); return 1; }
      if (cmd !== 'read' && step === 1 && form.fields.length === 0) {
        stamp();
        result.ok = false;
        result.error = 'No form fields were found on this page, so nothing was filled in. Open the form itself and try again.';
        const g0 = await readGuardState(s.page).catch(() => ({ blockedSubmits: 0, clicks: [] }));
        Object.assign(result, { blockedSubmits: g0.blockedSubmits, clicks: g0.clicks, filledCount: 0 });
        writeOut(args.out, result);
        return 1;
      }
      const entry = { step, fields: form.fields.length };
      if (cmd !== 'read') {
        const r = await fillFields(s.page, form.fields, answers, { cvPath, coverPath });
        entry.filled = r.filled; entry.missing = r.missing; result.notes.push(...r.notes);
        const warn = await verifyFill(s.page, form.fields, {}).catch(() => []);
        entry.warnings = warn.map((w) => w.message);
      }
      result.steps.push(entry);
      if (cmd !== 'drive') break;
      const stop = driveStop({ fieldCount: form.fields.length, headings: await headingsOf(s.page) });
      if (stop) { result.notes.push(stop); break; }
      // Move on only through a Next style button. safeClick refuses anything that could submit.
      const next = s.page.getByRole('button', { name: NEXT_RX }).first();
      if (!(await next.count().catch(() => 0))) break;
      const c = await safeClick(next);
      if (!c.clicked) { result.notes.push(`Stopped before "${c.label}": the helper never submits.`); break; }
      await s.page.waitForTimeout(800).catch(() => {});
    }
    const ms = await multiStepInfo(s.page).catch(() => null);
    if (ms && cmd !== 'drive') result.notes.push(ms.message);
    const g = await readGuardState(s.page).catch(() => ({ blockedSubmits: 0, clicks: [] }));
    result.blockedSubmits = g.blockedSubmits;
    result.clicks = g.clicks;
    result.filledCount = result.steps.reduce((n, st) => n + (Array.isArray(st.filled) ? st.filled.length : 0), 0);
    stamp();
    writeOut(args.out, result);
    if (cmd !== 'read') {
      // All filling has ended: from now on the person's own click on Submit works, in every frame and on later pages.
      await releaseSubmits(s.context).catch(() => {});
      console.log('The form is filled in. Check it, then send it yourself. Close the window when you are done.');
      await waitForClose(s.browser, s.page, s.context);
    }
    return 0;
  } finally {
    await s.browser.close().catch(() => {});
  }
}

export async function main(argv) {
  const args = parseArgs(argv);
  const cmd = args._[0];
  if (args.help || args.h || !['read', 'fill', 'drive'].includes(cmd)) {
    console.log(USAGE);
    return args.help || args.h ? 0 : 2;
  }
  try {
    if (typeof args.url !== 'string') throw new Error('--url is required');
    const loginMode = args['login-wait'] !== undefined;
    if (cmd !== 'read' && !loginMode && typeof args.answers !== 'string') throw new Error('--answers is required');
    if (loginMode && (cmd !== 'drive' || args['login-wait'] !== true || typeof args['form-out'] !== 'string' || typeof args['approved-file'] !== 'string')) throw new Error('--login-wait works only with drive and needs --form-out <file> and --approved-file <file>');
    checkPaths(args);
    return await run(cmd, args);
  } catch (e) {
    const message = plainError(e);
    try { if (typeof args.out === 'string') writeOut(args.out, { ok: false, error: message, blocked: e && e.code === 'blocked-url' }); } catch { /* ignore */ }
    console.error(message);
    return 1;
  }
}

if (isMainModule(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes('-h')) argv.push('--help');
  process.exitCode = await main(argv);
}
