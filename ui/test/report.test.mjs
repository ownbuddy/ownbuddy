// Report a problem: the details hold nothing personal, the preview is the link's text, warnings, the four links.
// Nothing here depends on this computer: the system facts are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync } from 'node:fs';
import { startApp, get } from './helpers.mjs';
import { pageType } from '../src/page-type.mjs';
import { details, buildReport, findPrivate, browserName, MAX_LINK, CUT_NOTE } from '../src/report.mjs';
import { taskCard } from '../src/pages/task-card.mjs';
import { problemPage } from '../src/pages/problem.mjs';
import { REPOSITORY } from '../../scripts/update/update.mjs';

const system = { version: '1.2.3', commit: 'abc1234', platform: 'darwin', macVersion: '15.1', node: '22.13.0' };
const TOKEN = 'a'.repeat(64);
const AGENT = 'Mozilla/5.0 (Macintosh; /Users/alex) Chrome/140.0 Safari/537.36';
const unescape = (s) => s.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const pre = (body, id) => { const m = new RegExp(`<pre id="${id}"[^>]*>([\\s\\S]*?)</pre>`).exec(body); return m && unescape(m[1]); };
const linkOf = (body) => { const m = /href="(https:\/\/github\.com\/[^"]*\/issues\/new[^"]*)"/.exec(body); return m && new URL(unescape(m[1])); };

function send(port, fields, headers = {}) {
  const data = new URLSearchParams({ csrf: TOKEN, ...fields }).toString();
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path: '/report', method: 'POST', headers: {
      'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(data), cookie: `lo_csrf=${TOKEN}`,
      origin: `http://127.0.0.1:${port}`, 'user-agent': AGENT, ...headers } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => ok({ status: res.statusCode, body }));
    });
    req.on('error', fail);
    req.end(data);
  });
}
const withApp = async (fn) => {
  const app = await startApp({ reportSystem: system, csrfToken: TOKEN });
  try { await fn(app.port); } finally { await app.close(); }
};

test('page type: numbers, names and home paths never enter the technical details', () => {
  assert.equal(pageType('/career/applications/4821'), '/career/applications/<number>');
  assert.equal(pageType('/people/alex-example'), '/people/<name>');
  assert.equal(pageType('/notes/acme-gmbh/2026-12-01-call'), '/notes/<name>/<name>');
  assert.equal(pageType('/career/applications/<number>'), '/career/applications/<number>');
  for (const bad of ['/Users/alex/x', '/career/applications/77/offer/20261201', '/people/alex/x/y?q=4821', 'alex', '/x4821', '//alex', '/settings/alex']) {
    assert.doesNotMatch(pageType(bad), /alex|\d/i, bad);
  }
  const list = details({ system: { ...system, version: '/Users/alex', commit: 'alex', macVersion: 'alex' }, agent: AGENT, page: pageType('/people/alex'), screen: '/Users/alex' });
  assert.doesNotMatch(JSON.stringify(list), /alex|Users/);
  assert.equal(browserName(AGENT), 'Chrome');
});

test('the preview is, letter for letter, the text in the link', () => withApp(async (port) => {
  const r = await send(port, { what: 'The <b> "save" & button\r\nstops ü 🎉 100%', expected: 'It saves', before: '#1 + a=b', details: '1', screen: '390x844', from: '/career/applications/<number>' });
  assert.equal(r.status, 200);
  const link = linkOf(r.body);
  assert.equal(`${link.origin}${link.pathname}`, `${REPOSITORY}/issues/new`);
  assert.equal(link.searchParams.get('body'), pre(r.body, 'report-body'));
  assert.equal(link.searchParams.get('title'), 'The <b> "save" & button');
  assert.match(link.searchParams.get('body'), /- Page: `\/career\/applications\/<number>`\n- Screen size: 390x844$/);
  assert.match(r.body, /target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(r.body, /<b> "save"/);
  assert.doesNotMatch(r.body, / style=/);
}));

test('details can be left out, and the first box is needed', () => withApp(async (port) => {
  const r = await send(port, { what: 'It stops', from: '/settings' });
  assert.equal(linkOf(r.body).searchParams.get('body'), '### What happened?\n\nIt stops');
  const none = await send(port, { what: '   ', from: '/settings' });
  assert.equal(none.status, 400);
  assert.equal(linkOf(none.body), null);
}));

test('a long text is shortened in the link and kept whole for Copy', () => withApp(async (port) => {
  const what = `${'ü🎉 broken '.repeat(900)}END`;
  const r = await send(port, { what, details: '1', from: '/' });
  const link = linkOf(r.body);
  assert.ok(link.href.length <= MAX_LINK);
  assert.equal(link.searchParams.get('body'), pre(r.body, 'report-body'));
  assert.ok(link.searchParams.get('body').includes(CUT_NOTE) && link.searchParams.get('body').includes('Node version'));
  assert.ok(pre(r.body, 'report-full').includes(what));
  assert.ok(buildReport({ what: '🎉'.repeat(3000) }).link.length <= MAX_LINK);
}));

test('email, phone, home path and long number are flagged before the link is shown', () => withApp(async (port) => {
  for (const [text, kind] of [['write alex@example.com', 'email address'], ['call +00 30 1234567', 'phone number'], ['call 0151 0000000', 'phone number'],
    ['in /Users/alex/cv.pdf', 'home folder path'], ['in C:\\Users\\alex\\x', 'home folder path'], ['id 123456789', 'long number']]) {
    assert.equal(findPrivate(text)[0]?.[0], kind, text);
    const r = await send(port, { what: 'x', before: text, from: '/' });
    assert.match(r.body, new RegExp(`${kind}: `), text);
    assert.equal(linkOf(r.body), null, text);
    assert.doesNotMatch(r.body, /data-copy=/);
    const token = /name="anyway" value="([0-9a-f]+)"/.exec(r.body)[1];
    assert.ok(linkOf((await send(port, { what: 'x', before: text, from: '/', anyway: token })).body), 'kept on purpose');
    assert.equal(linkOf((await send(port, { what: 'x', before: `${text} more`, from: '/', anyway: token })).body), null, 'a changed text is warned again');
  }
  assert.deepEqual(findPrivate('On 2026-12-23 it failed twice with 500 and version 22.13.0'), []);
  for (const fine of ['2026-12-23 14:05', '1.12.2026 - 5.12.2026', 'Chrome 140.0.7339.80', 'it cost 1.234.567,00 euro']) assert.deepEqual(findPrivate(fine), [], fine);
  for (const phone of ['176.123.456.78', '176.123.456', '+49 30 1234567']) assert.equal(findPrivate(phone).length, 1, phone);
}));

test('local page addresses, data and disk paths, encoded home paths and keys are flagged', () => {
  const local = 'address of a page in your Ownbuddy';
  const fake = 'x'.repeat(10);
  for (const [piece, kind] of [
    ['http://localhost:3100/people/alex-example', local], ['127.0.0.1:3100/notes/acme', local], ['http://[::1]:3100/letters/x', local],
    ['data/people/alex-example.md', 'path to your own files'], ['data/career/cv.md', 'path to your own files'], ['data/reminders.md', 'path to your own files'],
    ['/Volumes/AlexDisk/cv.pdf', 'disk or folder path'],
    ['%2FVolumes%2FAlexDisk%2Fcv.pdf', 'disk or folder path'],
    ['/volumes/AlexDisk/cv.pdf', 'disk or folder path'],
    ['%252fVOLUMES%252fAlexDisk', 'disk or folder path'],
    ['/Volumes/Dr Miller Clinic/scan.pdf', 'disk or folder path'],
    ["/media/sam/Sam's stick/a b.md", 'disk or folder path'],
    ['/run/media/sam/Old Disk', 'disk or folder path'],
    ['%2FUsers%2Falex%2Fcv.pdf', 'home folder path'], ['%2fhome%2falex', 'home folder path'], ['C%3A%5CUsers%5Calex', 'home folder path'],
    [`ghp_${fake}`, 'secret key'], [`gho_${fake}`, 'secret key'], [`github_pat_${fake}`, 'secret key'], [`sk-${fake}`, 'secret key'], [`AKIA${'X'.repeat(16)}`, 'secret key'],
  ]) assert.deepEqual(findPrivate(`see ${piece} now`).map((f) => f[0]), [kind], piece);
  assert.equal(findPrivate('see http://localhost:3100/people/alex-example now')[0][1], 'http://localhost:3100/people/alex-example');
  // the whole rest of the line: a disk's name may hold spaces
  for (const path of ['/Volumes/Dr Miller Clinic/scan.pdf', "/media/sam/Sam's stick"]) assert.equal(findPrivate(`in ${path}\nnext line`)[0][1], path);
  assert.deepEqual(findPrivate('see https://example.com/media/press kit'), []);
  assert.deepEqual(findPrivate('a risk-free task-list on localhost:3100 keeps the metadata/notes and data/time'), []);
});

test('Unicode spaces and dashes do not hide a phone number, and the piece shown is the typed one', () => {
  for (const s of [' ', ' ', ' ', '–', '‑', '−']) {
    const phone = ['+00', '30', '1234567'].join(s);
    assert.deepEqual(findPrivate(`😀 call ${phone} today`), [['phone number', phone]], `U+${s.codePointAt(0).toString(16)}`);
  }
});

test('the page says plainly that opening the link gives the text to GitHub', () => withApp(async (port) => {
  const r = await send(port, { what: 'It stops', from: '/' });
  assert.match(r.body, /Opening the link gives this text to GitHub, and your browser history keeps it\./);
  assert.doesNotMatch(r.body, /Nothing is sent/);
}));

test('a post needs the same site and the token', () => withApp(async (port) => {
  assert.equal((await send(port, { what: 'x' }, { origin: 'http://evil.example' })).status, 403);
  assert.equal((await send(port, { what: 'x' }, { cookie: 'lo_csrf=wrong' })).status, 403);
}));

test('the four places link to the page with the page type filled in', () => withApp(async (port) => {
  const settings = (await get(port, '/settings')).body;
  assert.match(settings, /id="report">.*href="\/report\?from=%2Fsettings"/s);
  assert.match((await get(port, '/people/alex-example')).body, /class="keys-help"[\s\S]*href="\/report\?from=%2Fpeople%2F%3Cname%3E"/);
  assert.match(problemPage(500, 'Server error', '/career/applications/12').body.__html, /href="\/report\?from=%2Fcareer%2Fapplications%2F%3Cnumber%3E"/);
  assert.doesNotMatch(problemPage(400, 'Wrong', '/x').body.__html, /\/report/);
  const run = { id: '20261209-100000-0000000a', kind: 'assistant', status: 'failed', params: {} };
  assert.match(taskCard(run, { csrf: TOKEN, decisions: {} }).__html, /href="\/report\?from=%2Ftasks"/);
  const page = (await get(port, '/report?from=%2Fpeople%2Falex-example')).body;
  assert.match(page, /name="from" value="\/people\/&lt;name&gt;"/);
  assert.doesNotMatch(page, /alex-example/);
  assert.match(page, /can be read by everyone/);
}));

test('no request leaves the app: the report code holds no network call', () => {
  for (const f of ['../src/report.mjs', '../src/report-wiring.mjs', '../src/pages/report.mjs', '../static/report.js']) {
    assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), /fetch\(|node:https?|node:net|XMLHttpRequest|sendBeacon|WebSocket|dataDir/, f);
  }
});

test('a failed run page links to the report page without its own id', async () => {
  const { reportHref: href } = await import('../src/page-type.mjs');
  assert.equal(href('/career/runs/abc123'), `/report?from=${encodeURIComponent('/career/runs/<id>')}`);
  const src = await (await import('node:fs/promises')).readFile(new URL('../src/pages/career-run.mjs', import.meta.url), 'utf8');
  assert.match(src, /run\.status === 'failed' \? html`<p><a href="\$\{reportHref\(/);
});
