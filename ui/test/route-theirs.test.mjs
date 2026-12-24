// The new names (look/phrases.mjs) never reach text a person or Claude wrote. Two worlds hold the same made-up data,
// whose companies, roles and notes are the very words the new look renames. In the second one a word joiner sits inside
// each of them, so no renaming can match it. With the joiners taken out again the two sets of pages must be the same.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { request } from 'node:http';
import { WORLDS, runWorld, cleanupWorlds, post } from './reach-world.mjs';
import { startApp, get, makeTemp, writeFiles } from './helpers.mjs';
import { tracker, trackerRow } from './reach-world.mjs';

const WJ = '\u2060';
const MARK = /[\uFDD0\uFDD1]/;
const SWAP = [
  ['Delta Example', 'Pipeline'], ['Pinewood', 'Inbox'], ['Cobalt', 'Portals'], ['Examplia', 'Follow-ups'], ['Vireo', 'the tracker'],
  ['Backend Engineer', 'Evaluated'], ['Platform Engineer', 'Runs'], ['asked for news', 'Offer via the Inbox, Follow-ups on Today'],
  ['Made-up prep.', 'Apply for me from the tracker to your Inbox.'], ['Made-up notes.', 'My Portals are in the Pipeline.'],
  ['Made-up active scan', 'free scan of the tracker'], ['Built a small payments service in Node.js', 'Built the Inbox for the tracker'],
];
const joined = (word) => `${word[0]}${WJ}${word.slice(1)}`;
const plain = (s) => s.replaceAll(WJ, '').replaceAll('%E2%81%A0', '');
// what differs between any two runs: tokens, ids, clock times, which headings are blurred (a company may be called "Inbox"; the page of one job blurs its title anyway), the name of the test's own folder
const steady = (s) => plain(s).replaceAll(' class="private"', '').replaceAll('class="private ', 'class="').replace(/lo-reach-theirs(?:Plain|Joined)-\w+/g, 'FOLDER').replace(/\bav-\d\b/g, 'av').replace(/\(\d+ characters\)/g, '(n)').replace(/[0-9a-f]{8}-[0-9a-f-]{27}\b|\b\d{8}-\d{6}-[0-9a-f]{8}\b|\b[0-9a-f]{16,}\b/g, 'ID').replace(/\b\d\d:\d\d(:\d\d)?\b/g, 'TIME');

function rewrite(dir, write) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { rewrite(p, write); continue; }
    if (p.endsWith('.pdf')) continue;
    let s = readFileSync(p, 'utf8');
    for (const [from, to] of SWAP) s = s.replaceAll(from, () => write(to));
    writeFileSync(p, s);
  }
}
const world = (write) => (dataDir) => { const w = WORLDS.tracker(dataDir); rewrite(dataDir, write); return w; };
WORLDS.theirsPlain = world((w) => w);
WORLDS.theirsJoined = world(joined);
after(cleanupWorlds);

test('every page of the new look shows names, roles and notes as written', { timeout: 420000 }, async () => {
  const a = await runWorld('theirsPlain', 'route');
  const b = await runWorld('theirsJoined', 'route');
  const other = new Map([...b.pages].map(([url, p]) => [steady(url), steady(p.body)]));
  let compared = 0;
  const differ = [];
  for (const [url, page] of a.pages) {
    assert.ok(!MARK.test(page.body), `a mark reached the browser on ${url}`);
    const twin = other.get(steady(url));
    if (twin === undefined) continue;
    compared += 1;
    const mine = steady(page.body);
    if (mine === twin) continue;
    let i = 0;
    while (mine[i] === twin[i]) i += 1;
    differ.push(`${url}: …${mine.slice(i - 60, i + 60)}… / …${twin.slice(i - 60, i + 60)}…`);
  }
  assert.ok(compared > 100, `only ${compared} pages`);
  assert.deepEqual(differ.slice(0, 8), []);
});

async function pages(t, write) {
  const temp = makeTemp();
  const word = (w) => write(w);
  writeFiles(temp.dataDir, {
    'career/data/applications.md': tracker([trackerRow(1, 'Evaluated', { company: word('Inbox'), note: word('Offer via the Inbox') }), trackerRow(2, 'Applied', { company: word('Portals') })]),
    'career/cv.md': `# Example Person\n\n## Summary\n\n${word('Pipeline')}\n`,
  });
  const app = await startApp({ ...temp, look: 'route', csrfToken: 'c'.repeat(64) });
  t.after(async () => { await app.close(); temp.cleanup(); });
  const seen = [];
  const take = async (path) => { const r = await get(app.port, path); seen.push(r); return r.body; };
  const press = async (action, fields) => {
    const r = await post(app.port, `/career/do/${action}`, fields);
    assert.equal(r.status, 303, `${action}: ${r.body.slice(0, 200)}`);
    assert.ok(!MARK.test(r.to));
    const confirm = await take(r.to);
    const done = await post(app.port, r.to, {});
    const result = done.to ? await take(done.to) : done.body;
    seen.push({ body: result, headers: {} });
    return [confirm, result];
  };
  const shown = [];
  shown.push(...await press('status', { n: '1', status: 'Applied' }));
  shown.push(...await press('followup-log', { n: '2', date: '2026-12-09', channel: 'Email', contact: word('Runs'), note: word('Follow-ups on Today, the tracker') }));
  shown.push(...await press('delete', { n: '1' }));
  for (const path of ['/career/history', '/career/applications/2', '/career/nothing', '/tasks/count', '/static/route.css']) shown.push(await take(path));
  return { shown: shown.map(steady), seen };
}

test('confirm, result, history, error and data answers: names as written, and no mark in any of them', { timeout: 120000 }, async (t) => {
  const a = await pages(t, (w) => w);
  const b = await pages(t, joined);
  assert.deepEqual(a.shown, b.shown);
  for (const r of a.seen) assert.ok(!MARK.test(`${r.body}${JSON.stringify(r.headers)}`));
  assert.match(a.shown[0], /Inbox/);
  assert.match(a.shown[0], /To decide/);
});

test('marks that are already in a Markdown text are taken out, so they cannot open the text around them', async () => {
  const { marking } = await import('../src/look/theirs.mjs');
  const { renderMarkdown } = await import('../src/md.mjs');
  const out = marking.run(true, () => renderMarkdown('x \uFDD1\uFDD1 the tracker').__html);
  assert.equal((out.match(/\uFDD1/g) ?? []).length, (out.match(/\uFDD0/g) ?? []).length);
  assert.match(out, /^\uFDD0[^\uFDD0\uFDD1]*the tracker[^\uFDD0\uFDD1]*\uFDD1$/);
});
