// Walks Job hunt the way a person does, in a browser, on Windows, Linux or a Mac: a pasted job is scored and saved, then
// "Apply for me" makes the CV and the cover letter, reads the form and fills it. The app, the real Claude Code program, the
// PDF maker and the form window are the real ones. The answers of the AI come from a made-up service on this computer:
// no account, no cost, nothing is sent to an employer. Made-up data in a temp folder.
//   node walk.mjs <repo folder>        WALK_WINDOW=1 shows the real form window (needs a screen)
// WALK_REAL=1 asks the real AI with this computer's own sign in (it costs usage; never on GitHub). WALK_CV=<file>: a made-up CV for it.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { POSTING } from './posting.mjs';

const repo = resolve(process.argv[2] ?? '.'); const REAL = process.env.WALK_REAL === '1';
const PORT = 3196; const at = `http://localhost:${PORT}`;
const base = mkdtempSync(join(tmpdir(), 'job hunt ')); const data = join(base, 'data'); const career = join(data, 'career');
const { chromium } = createRequire(join(repo, 'job-search', 'package.json'))('playwright');
const put = (p, t) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, t); };
put(join(career, 'cv.md'), process.env.WALK_CV ? readFileSync(process.env.WALK_CV, 'utf8') : '# Sam Example\n\nsam@example.com, Berlin\n\n## Experience\n\n### Example GmbH, Berlin\n\nBackend Engineer, 2020 to 2026\n\n- Built a small service in Node.js\n');
put(join(career, 'config', 'profile.yml'), 'candidate:\n  full_name: Sam Example\n  email: sam@example.com\n  location: Berlin\ntarget_roles:\n  primary:\n    - Backend Engineer\n');
put(join(data, 'ui-state', 'settings.json'), JSON.stringify({ modules: { career: true }, look: 'route' }));

const who = { name: 'Sam Example', email: 'sam@example.com', location: 'Berlin' };
const report = '# Evaluation: Acme Example - Backend Engineer\n\n**Score:** 4.3/5\n\n## Red flags\n\n- None found\n\n## Machine Summary\n\n```yaml\ncompany: Acme Example\nrole: Backend Engineer\nscore: 4.3\n```\n';
const ANSWERS = {
  evaluate: `<<report-md>>\n${report}<</report-md>>\nVERDICT: 4.3/5 - made up`,
  pdf: `<<cv-json>>\n${JSON.stringify({ lang: 'en', country: 'DE', candidate: who, summary: 'Made-up tailored CV.' })}\n<</cv-json>>\nVERDICT: 5/5 - ok`,
  cover: `Dear team,\n\nI would like to work on your backend.\n\n\`\`\`json\n${JSON.stringify({ candidate: who, letter: { role_title: 'Backend Engineer', company: 'Acme Example', opening: 'Dear team, I would like to work on your backend.', profile_intro: 'I build small, reliable services.', closing: 'Thank you.' }, user_inputs: [] })}\n\`\`\`\nVERDICT: 5/5 - complete letter`,
  prefill: JSON.stringify({ 'Full name': 'Sam Example', Email: 'sam@example.com', 'Why do you want to work at Acme Example?': 'I like small services.' }),
};
const kindOf = (p) => (/helping the user fill a job application form/.test(p) ? 'prefill' : /tailoring the user's ATS-optimized CV/.test(p) ? 'pdf' : /drafting a cover letter/.test(p) ? 'cover' : 'evaluate');
const asked = [];
const service = createServer((req, res) => {
  let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
    if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"input_tokens":1}'); return; }
    const { model, messages } = JSON.parse(body); const kind = kindOf(JSON.stringify(messages)); asked.push(kind);
    const ev = [['message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
      ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }], ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: ANSWERS[kind] } }], ['content_block_stop', { index: 0 }],
      ['message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }], ['message_stop', {}]];
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(ev.map(([type, v]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...v })}\n\n`).join(''));
  });
});
await new Promise((ok) => service.listen(0, '127.0.0.1', ok));
const app = spawn(process.execPath, ['--import', pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'stand-ins.mjs')).href, join(repo, 'ui', 'server.mjs')], { cwd: repo, stdio: 'inherit',
  env: { ...process.env, PORT: String(PORT), OWNBUDDY_DATA_DIR: data, OWNBUDDY_UPDATE_CHECK: '0', OWNBUDDY_JOBS: '0', OWNBUDDY_MAC_APP: '0', OWNBUDDY_PHONE: '0', MADE_UP_SERVICE: REAL ? '' : `http://127.0.0.1:${service.address().port}`, MADE_UP_CONFIG: join(base, 'config') } });

const problems = []; const started = Date.now();
const must = (ok, what) => { console.log(`${ok ? 'ok ' : 'BAD'} ${what} (${Math.round((Date.now() - started) / 1000)} s)`); if (!ok) problems.push(what); return ok; };
const files = (d) => { try { return readdirSync(join(career, d)); } catch { return []; } };
const tracker = () => { try { return readFileSync(join(career, 'data', 'applications.md'), 'utf8'); } catch { return ''; } };
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const broken = []; page.on('pageerror', (e) => broken.push(`${page.url()} ${e.message}`));
  const text = () => page.locator('main').innerText().catch(() => '');
  const open = (form) => form.evaluate((f) => { for (let e = f; e; e = e.parentElement) if (e.tagName === 'DETAILS') e.open = true; });
  const until = async (re, s = 90) => { for (let i = 0; i < s * 2; i += 1) { if (re.test(await text())) return true; await page.waitForTimeout(500); } return false; };
  const press = async (name) => { const b = page.getByRole('button', { name, exact: typeof name === 'string' }).locator('visible=true').first(); await b.scrollIntoViewIfNeeded({ timeout: 10000 }); await b.click({ timeout: 10000 }); await page.waitForLoadState(); };
  const confirm = async () => { const f = page.locator('main form[action*="confirm"]:not([action*="cancel"]) button[type=submit]').first(); if (/\/confirm\//.test(page.url()) && await f.count()) { await f.click(); await page.waitForLoadState(); } };
  for (let i = 0; i < 60; i += 1) { try { await page.goto(at); break; } catch { await new Promise((ok) => setTimeout(ok, 500)); } }

  // 1. A pasted job: scored and saved, all by buttons.
  await page.goto(`${at}/career`);
  const evaluate = page.locator('form[action="/career/do/ai-evaluate"]').filter({ has: page.locator('textarea') }).first();
  await open(evaluate);
  await evaluate.locator('textarea').first().fill(POSTING);
  await evaluate.locator('button[type=submit]').first().click(); await page.waitForLoadState(); await confirm();
  must(await until(REAL ? /\d(\.\d)?\s?(\/|out of)\s?5/ : /4\.3/, REAL ? 600 : 90), 'a pasted job is scored and the score is shown');
  const save = page.locator('main form[action*="apply"] button[type=submit]').first();
  if (must(await save.count() > 0, 'the result has a save button')) { await save.click(); await page.waitForLoadState(); await confirm(); }
  for (let i = 0; i < 40 && !/Acme Example/.test(tracker()); i += 1) await page.waitForTimeout(250);
  must(/Acme Example \|.*Backend Engineer/.test(tracker()) && files('reports').some((f) => f.endsWith('.md')), 'the report and the row in My jobs are saved');

  // 2. Apply for me, from a link to the filled form.
  await page.goto(`${at}/career`);
  const paste = page.locator('form[action="/career/do/paste-jobs"]').first();
  await open(paste);
  await paste.locator('textarea').first().fill('https://jobs.example.com/acme/1');
  await paste.locator('button[type=submit]').first().click(); await page.waitForLoadState(); await confirm();
  const ready = await until(/Check everything before anything is typed|Try this step again|Apply anyway/, REAL ? 900 : 180);
  must(ready && /Check everything before anything is typed/.test(await text()), 'score, CV, cover letter and answers are ready to check');
  if (problems.length) console.log((await text()).slice(0, 1500));
  must(files('output').filter((f) => /^cv-.*\.pdf$/.test(f)).length === 1 && files('output').some((f) => /cover.*\.pdf$/.test(f)), 'the CV and the cover letter are PDF files');
  if (!REAL) must(['evaluate', 'pdf', 'cover', 'prefill'].every((k) => asked.includes(k)), `Claude was asked for each part: ${asked.join(', ')}`);
  await press('Fill the form');
  const filled = await until(/Check the form in the open window|Try this step again/, 60);
  must(filled && /Check the form in the open window/.test(await text()), 'the form is filled and waits for the person to press Submit');
  if (!/Check the form in the open window/.test(await text())) console.log((await text()).slice(0, 1500));
  else { await press('I submitted it'); await confirm(); }
  for (let i = 0; i < 40 && !/\| Applied \|/.test(tracker()); i += 1) await page.waitForTimeout(250);
  must(/\| Applied \|/.test(tracker()), '"I submitted it" marks the job as Applied');

  // 3. Every Job hunt page opens, also the second time, and how long that takes.
  const slow = [];
  for (const p of ['/', '/career', '/career/inbox', '/career/scan', '/career/scan?tab=scheduled', '/career/portals', '/career/applications', '/career/applications/1', '/career/follow-ups', '/career/one-click', '/career/cv', '/career/design', '/career/skills', '/career/documents', '/career/analytics', '/career/history', '/career/apply-helper', '/career/assistant', '/career/compare', '/career/selection', '/career/runs', '/career/settings', '/getting-ready', '/settings']) {
    const times = [];
    for (let i = 0; i < 2; i += 1) { const t = Date.now(); const r = await page.goto(at + p); times.push(Date.now() - t); if (!r || r.status() !== 200) { must(false, `${p} answers ${r?.status()}`); break; } }
    slow.push([times.at(-1), times[0], p]);
  }
  slow.sort((a, b) => b[0] - a[0]);
  console.log(`page times, second and first look: ${slow.slice(0, 8).map(([b, a, p]) => `${p} ${b} ms (${a} ms)`).join(', ')}`);
  must(slow.every(([b]) => b < 3000), 'every Job hunt page opens within 3 seconds the second time');
  must(broken.length === 0, `no page has a script error ${broken.slice(0, 3).join(' ; ')}`);
} catch (e) { must(false, `the walk stopped: ${e.message.split('\n')[0]}`); } finally {
  await browser.close(); app.kill(); service.close(); service.closeAllConnections();
}
if (REAL) console.log(`what was made lies in ${base}`);
console.log(problems.length ? `${problems.length} problem(s)` : 'Job hunt works from start to end.');
process.exit(problems.length ? 1 : 0);
