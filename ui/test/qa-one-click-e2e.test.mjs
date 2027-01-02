// QA, Task 14: one job through the real app, past the 4.0 gate, to "filled". Fake Claude, real ui-write and PDF scripts,
// fake network scripts (see qa-world.mjs). Made-up data in temp folders, example.com only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { NEEDS_PDF, makeWorld, post, until, enc, reportText, JOB_URL, EMPLOYER_URL, TOKEN } from './qa-world.mjs';
import { createOneClickStore } from '../src/data/one-click-store.mjs';

const worlds = [];
after(() => { for (const w of worlds) rmSync(w.root, { recursive: true, force: true }); });

export async function boot(opts = {}) {
  const w = opts.world ?? makeWorld(opts);
  worlds.push(w);
  w.save();
  const app = await startApp({ dataDir: w.dataDir, rootDir: w.rootDir, csrfToken: TOKEN, runsOptions: { claudePath: w.claudePath, killGraceMs: 200 }, ...(opts.app ?? {}) });
  const store = createOneClickStore({ stateDir: join(w.dataDir, 'ui-state') });
  const begin = async (url = JOB_URL, extra = '') => {
    const s = await post(app.port, '/career/do/one-click-start', `url=${enc(url)}${extra}`);
    if (s.status !== 303) return { start: s };
    const c = await post(app.port, s.headers.location, '');
    const m = /\/career\/one-click\/(\d{8}-\d{6}-[0-9a-f]{8})$/.exec(c.headers.location || '');
    return { start: s, confirm: c, id: m?.[1] };
  };
  const wait = (id, ...statuses) => until(() => { const j = store.get(id); return j && statuses.includes(j.status) ? j : null; });
  const act = (name, id, extra = '') => post(app.port, `/career/do/${name}`, `id=${id}${extra}`);
  return { w, app, store, begin, wait, act, page: (id) => get(app.port, `/career/one-click/${id}`) };
}

test('one job, end to end: score 4.3, CV, cover, form read, answers, fill; every file saved where the buttons save it', NEEDS_PDF, async () => {
  const t = await boot();
  try {
    const { id } = await t.begin();
    assert.ok(id, 'job started');
    const job = await t.wait(id, 'running', 'filled', 'stopped', 'waiting');
    const checking = await until(() => { const j = t.store.get(id); return ['filled', 'stopped', 'waiting'].includes(j.status) ? j : null; }, 90000);
    assert.equal(checking.status, 'waiting', JSON.stringify(checking.steps) + checking.reasonText);
    assert.equal(checking.ask, 'check');
    assert.ok(job);
    // the check comes first: nothing was typed or uploaded yet, and the check shows what will be
    assert.deepEqual(t.w.calls().filter((c) => c.script === 'apply-helper.mjs').map((c) => c.argv[0]), ['read']);
    assert.equal(checking.check.host, 'jobs.example.com');
    assert.equal(checking.check.newHost, false);
    assert.ok(checking.check.answers.some((a) => a.label === 'Email'));
    assert.equal(existsSync(join(t.w.dataDir, 'ui-state', `apply-answers-n${checking.n}.json`)), true);
    // the check page, through the real engine, shows the real letter text
    const shown = await t.page(id);
    assert.match(shown.body, /I would like to work on your backend/);
    assert.doesNotMatch(shown.body, /letter text could not be read/);
    const ok = await t.act('one-click-approve', id, `&hash=${t.store.get(id).check.hash}`);
    assert.equal(ok.status, 303, ok.body.slice(0, 300));
    const done = await until(() => { const j = t.store.get(id); return ['filled', 'stopped'].includes(j.status) ? j : null; }, 30000);
    assert.equal(done.status, 'filled', JSON.stringify(done.steps) + done.reasonText);
    // order of steps and what each did
    for (const k of ['employer', 'fetch', 'score', 'save', 'cv', 'cvSave', 'cover', 'coverSave', 'read', 'draft', 'answers', 'check']) assert.equal(done.steps[k].status, 'done', `${k}: ${JSON.stringify(done.steps[k])}`);
    assert.equal(done.steps.fill.status, 'running');
    assert.equal(done.gate, 'pass');
    assert.equal(done.score, 4.3);
    assert.equal(done.employerUrl, EMPLOYER_URL);
    // criterion 4: report, tracker row, CV PDF, cover letter PDF saved where the existing buttons save them
    assert.equal(t.w.reports().length, 1);
    assert.match(t.w.tracker(), /Acme Example/);
    assert.match(t.w.tracker(), /4\.3\/5/);
    const outs = t.w.outputs();
    assert.ok(outs.some((f) => /^cv-.*\.pdf$/.test(f)), outs.join());
    assert.ok(outs.includes(outs.find((f) => /^cv-.*\.pdf$/.test(f)).replace(/\.pdf$/, '.html')), outs.join()); // B: the HTML stays for CV Studio
    assert.ok(outs.some((f) => /cover.*\.pdf$/.test(f)), outs.join());
    // Claude ran exactly four times: the score first, the CV and the letter together, the answers last
    const order = t.w.claudeCalls().map((c) => c.kind);
    assert.deepEqual([order[0], ...order.slice(1, 3).sort(), order[3], order.length], ['evaluate', 'cover', 'pdf', 'prefill', 4]);
    // no Claude run had a write or web tool
    for (const c of t.w.claudeCalls()) {
      const a = c.argv.join(' ');
      assert.match(a, /--permission-mode dontAsk/);
      assert.doesNotMatch(a, /--allowedTools[^-]*\b(Write|Edit|Bash|WebFetch|WebSearch)\b/);
    }
    // the form was read first, then driven with both uploads
    const helper = t.w.calls().filter((c) => c.script === 'apply-helper.mjs');
    assert.deepEqual(helper.map((c) => c.argv[0]), ['read', 'drive']);
    assert.match(helper[1].cv, /output\/cv-.*\.pdf$/);
    assert.match(helper[1].cover, /output\/.*cover.*\.pdf$/);
    assert.ok(!helper.some((c) => c.argv.some((a) => /submit/i.test(a))), 'no submit style argument');
    // answers saved under the key of the row
    const key = join(t.w.dataDir, 'ui-state', `apply-answers-n${done.n}.json`);
    assert.ok(existsSync(key));
    assert.equal(JSON.parse(readFileSync(key, 'utf8')).Email, 'person@example.com');
    // the page: check the window, left empty, I submitted it, links
    await until(async () => (await t.page(id)).body.includes('Check the form in the open window'));
    const page = await t.page(id);
    assert.equal(page.status, 200);
    assert.match(page.body, /click Submit yourself/);
    assert.match(page.body, /Salary expectation/);
    assert.match(page.body, /I submitted it/);
    assert.match(page.body, /CV PDF<\/a> · <a href="\/career\/applications\/\d+\/cv-studio">Review and change it in CV Studio/); // B: the CV opens in CV Studio
    assert.match(page.body, /Cover letter/);
    assert.match(page.body, /Form helper/);
    // criterion 6: "I submitted it" marks the row Applied (the existing status action with its confirm page)
    const st = await post(t.app.port, '/career/do/status', `n=${done.n}&status=Applied&back=${enc(`/career/one-click/${id}`)}`);
    assert.equal(st.status, 303, st.body.slice(0, 300));
    if (/confirm/.test(st.headers.location)) {
      const ok = await post(t.app.port, st.headers.location, '');
      assert.equal(ok.status, 303, ok.body.slice(0, 300));
    }
    assert.match(t.w.tracker(), /\| Applied \|/);
    await until(() => t.store.get(id).status === 'done', 15000);
    // the fake window is still open: stop leaves nothing running
    const after2 = (await t.page(id)).body;
    assert.match(after2, /Marked as Applied|marked Applied/);
  } finally { await t.app.close(); }
});
