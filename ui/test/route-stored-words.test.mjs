// New look: a stored status word is never shown. Every page the crawl reaches, and the confirm, result, history,
// compare and change-status pages of real actions. What a person or Claude wrote is left as written.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp, startApp, get, writeFiles } from './helpers.mjs';
import { WORLDS, TOKEN, copyJobSearch, fakeClaude, fakeDesign, runWorld, crawl, post, tracker, trackerRow, cleanupWorlds } from './reach-world.mjs';
import { STATUS_WORDS } from '../src/look/words.mjs';

test.after(cleanupWorlds);

const STORED = Object.entries(STATUS_WORDS).filter(([stored, shown]) => stored !== shown).map(([stored]) => stored);
const FOUND = new RegExp(`\\b(${STORED.join('|')})\\b`);
// written by the made-up person: must stay exactly like this
const COMPANY = 'Evaluated Labs';
const NOTE = 'Call if Rejected';

// What a reader sees: no scripts, no raw output folds, one entry per piece of text.
function visible(body) {
  return String(body)
    .replace(/<(script|style|pre|textarea)\b[\s\S]*?<\/\1>/g, ' ')
    .replace(/<details[^>]*>\s*<summary[^>]*>(?:(?!<\/summary>)[\s\S])*?Technical[\s\S]*?<\/details>/g, ' ')
    .split(/<[^>]*>/).map((t) => t.replaceAll(COMPANY, '').replaceAll(NOTE, '').trim()).filter(Boolean);
}
const leaks = (url, body) => visible(body).filter((t) => FOUND.test(t)).map((t) => `${url}: ${t.slice(0, 140)}`);

for (const name of Object.keys(WORLDS)) {
  test(`new look, world "${name}": no stored status word is shown`, async () => {
    const { pages, bad } = await runWorld(name, 'route');
    assert.deepEqual(bad, []);
    assert.deepEqual([...pages].flatMap(([url, p]) => leaks(url, p.body)), []);
  });
}

const ROWS = [
  trackerRow(1, 'Evaluated', { company: COMPANY, role: 'Backend Engineer', score: '4.2', note: NOTE }),
  trackerRow(2, 'SKIP', { company: 'Brightloom', role: 'Platform Engineer', score: '2.1' }),
  trackerRow(3, 'Responded', { company: 'Tidewell', role: 'Data Engineer', score: '4.0' }),
  trackerRow(4, 'Discarded', { company: 'Mossgate', role: 'API Engineer', score: '3.0' }),
];

async function world() {
  const { base, dataDir, rootDir, cleanup } = makeTemp();
  mkdirSync(join(rootDir, 'project'), { recursive: true });
  copyJobSearch(rootDir);
  writeFiles(dataDir, {
    'career/data/applications.md': tracker(ROWS),
    'career/data/pipeline.md': '# Pipeline\n\n## Pending\n\n- [ ] https://example.com/jobs/101 | Brightloom | Backend Engineer\n- [ ] https://example.com/jobs/102\n',
    'ui-state/settings.json': '{"alerts":{"on":false}}',
  });
  const app = await startApp({ dataDir, rootDir, csrfToken: TOKEN, look: 'route', runs: WORLDS.empty(dataDir).runs, designRun: fakeDesign(), claudeReady: () => true, claudeFind: { claudePath: fakeClaude(base), platform: 'darwin' } });
  const page = async (url) => (await get(app.port, url)).body;
  // press a button, read the question, say yes, read the answer
  const act = async (action, fields) => {
    const asked = await post(app.port, `/career/do/${action}`, fields);
    assert.equal(asked.status, 303, `${action}: ${asked.body.slice(0, 200)}`);
    const confirm = await page(asked.to);
    const done = await post(app.port, asked.to, {});
    assert.equal(done.status, 303, `${action} confirm: ${done.body.slice(0, 200)}`);
    return { confirm, result: await page(done.to.split('#')[0]), at: done.to };
  };
  return { app: { close: async () => { await app.close(); cleanup(); } }, page, act };
}

test('new look: confirm, result, What changed, compare and change status show the new words', async () => {
  const { app, page, act } = await world();
  try {
    const seen = [];
    const keep = (label, out) => { seen.push(...leaks(`${label} confirm`, out.confirm), ...leaks(`${label} result`, out.result)); return out; };
    seen.push(...leaks('compare', await page('/career/compare?n=1&n=2&n=4')));
    const change = await page('/career/selection?n=1&n=2');
    seen.push(...leaks('change status', change));
    for (const stored of STORED) assert.match(change, new RegExp(`<option value="${stored}"[^>]*>${STATUS_WORDS[stored]}</option>`), `option ${stored} keeps its stored value`);
    const one = keep('one status', await act('status', { n: '1', status: 'SKIP', back: '/career/applications' }));
    assert.match(one.result, /href="\/career\/applications">Back to My jobs<\/a>/);
    assert.match(one.result, /href="\/career\/applications\/1">Open the job<\/a>/);
    const entry = /name="entry" value="([^"]+)"/.exec(one.result)[1];
    keep('undo', await act('status-undo', { n: '1', to: 'SKIP', entry, back: '/career/applications/1' }));
    const day = await act('interview-date', { n: '3', date: '2027-01-12', time: '10:00', back: '/career/applications/3' });
    keep('interview date', day);
    assert.match(day.result, /href="\/career\/applications\/3">Back to the job<\/a>/);
    assert.doesNotMatch(day.result, />Open the job<\/a>/);
    keep('many', await act('status', [['n', '3'], ['n', '4'], ['status', 'Evaluated'], ['back', '/career/applications'], ['csrf', TOKEN]].reduce((p, [k, v]) => (p.append(k, v), p), new URLSearchParams()))).result;
    keep('delete', await act('delete', { n: '2', back: '/career/applications' }));
    const history = await page('/career/history');
    seen.push(...leaks('what changed', history));
    assert.ok(history.includes(COMPANY), 'a company called Evaluated stays');
    assert.ok((await page('/career/applications/1')).includes(NOTE), 'a note stays as written');
    assert.deepEqual(seen, []);
  } finally {
    await app.close();
  }
});

test('new look: hiding and showing a job names it by title and company, and leads back', async () => {
  const { app, page, act } = await world();
  try {
    const hide = await act('inbox-skip', { line: '5', back: '/career/inbox' });
    assert.match(hide.confirm, /Hide Backend Engineer at Brightloom\./);
    assert.match(hide.result, /You confirmed: Hide Backend Engineer at Brightloom\./);
    assert.doesNotMatch(visible(hide.confirm + hide.result).join('\n'), /Skip (inbox|Line)|Line 5/);
    assert.match(hide.result, /href="\/career\/inbox">Back to Fresh for you<\/a>/);
    assert.match(await page('/career/history'), /Hide Backend Engineer at Brightloom\./);
    const show = await act('inbox-restore', { line: '5', back: '/career/inbox' });
    assert.match(show.confirm, /Show Backend Engineer at Brightloom again\./);
    assert.match(show.result, /You confirmed: Show Backend Engineer at Brightloom again\./);
    const bare = await act('inbox-skip', { line: '6', back: '/career/inbox' });
    assert.match(bare.confirm, /Hide this job\./);
  } finally {
    await app.close();
  }
});
