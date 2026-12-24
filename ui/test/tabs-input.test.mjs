// The other tabs: every suggestion button works as a browser sends it, names in any script, and a few form rules.
// Made-up data in temp folders, a fake claude program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { nameSlug } from '../src/data/name-slug.mjs';

const TOKEN = 'b'.repeat(64);
const TODAY = '2026-12-09';

function post(port, path, fields) {
  return new Promise((ok, fail) => {
    const data = new URLSearchParams([['csrf', TOKEN], ...fields.filter(([k]) => k !== 'csrf')]).toString();
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: `http://localhost:${port}`, Host: `localhost:${port}`, Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => ok({ status: res.statusCode, to: res.headers.location, body }));
    });
    req.on('error', fail);
    req.end(data);
  });
}
const plain = (s) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const attr = (tag, name) => plain(new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? '');

// Every button of a page that sends a ready-made value: { action, fields } exactly as a browser would post the form.
function suggestions(html, typed) {
  const out = [];
  for (const [, open, inner] of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/g)) {
    const fields = [];
    for (const [tag] of inner.matchAll(/<input\b[^>]*>/g)) {
      const type = attr(tag, 'type') || 'text';
      if (attr(tag, 'name') && !['file', 'checkbox', 'radio', 'submit'].includes(type)) fields.push([attr(tag, 'name'), type === 'text' ? typed : attr(tag, 'value')]);
    }
    for (const [, tag] of inner.matchAll(/(<textarea\b[^>]*>)/g)) fields.push([attr(tag, 'name'), typed]);
    for (const [tag, , label] of inner.matchAll(/(<button\b[^>]*class="chip"[^>]*>)([\s\S]*?)<\/button>/g)) {
      if (attr(tag, 'name')) out.push({ action: attr(open, 'action'), fields: [...fields, [attr(tag, 'name'), attr(tag, 'value')]], value: attr(tag, 'value'), label });
    }
  }
  return out;
}

const seed = {
  'ui-state/settings.json': '{"alerts":{"on":false}}',
  'learning/topics/sql.md': '# Topic: SQL\n\n## Notes\n',
  'people/people.md': '# People\n\n| Id | Name | Relation |\n|---|---|---|\n| sam | Sam | friend |\n',
  'notes/index.md': '| Topic | What | Folder | Last note | Group | Status |\n|---|---|---|---|---|---|\n| Garden | Plants | garden | 2026-12-01 | Home | Idea |\n',
  'notes/garden/notes.md': '# Garden\n\n## Where it stands\n\nJust started.\n\n## Open points\n\n## Notes\n',
};

test('the suggestion buttons of every tab run, with the box empty or filled', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, seed);
  const claude = makeFakeClaude(t.base);
  const app = await startApp({ csrfToken: TOKEN, dataDir: t.dataDir, rootDir: t.rootDir, claudePath: claude.path });
  try {
    const seen = new Set();
    for (const page of ['/learn', '/learn/sql', '/people', '/people/sam', '/expenses', '/expenses/owed', '/reminders', '/letters', '/notes', '/notes/garden', '/']) {
      const { body } = await get(app.port, page);
      for (const typed of ['', 'something I typed']) {
        for (const s of suggestions(body, typed)) {
          const r = await post(app.port, s.action, s.fields);
          assert.ok(r.status < 400, `${page}: "${s.label}" (${typed || 'empty box'}) gave ${r.status} ${r.body.replace(/<[^>]+>/g, ' ').match(/sent more than once|Please check[^.]*/)?.[0] ?? ''}`);
          // "Add a reminder from my words" needs words, so an empty box is asked for them
          if (!(typed === '' && s.value === 'add-reminder')) assert.doesNotMatch(String(r.to), /ask=empty/, `${page}: ${s.label}`);
          seen.add(page);
        }
      }
    }
    for (const page of ['/learn', '/people', '/people/sam', '/notes/garden']) assert.ok(seen.has(page), `no suggestion button found on ${page}`);
  } finally { await app.close(); }
});

test('a name in any script gives a safe folder; signs and emoji alone do not', () => {
  for (const name of ['தமிழ்', 'العربية', '中文', 'Привет', 'Go தமிழ் 2']) assert.match(nameSlug(name), /^[a-z0-9][a-z0-9-]{0,49}$/, name);
  assert.notEqual(nameSlug('தமிழ் 1'), nameSlug('العربية 1'));
  assert.equal(nameSlug('中文'), nameSlug('中文'));
  assert.equal(nameSlug('../../Café Menu'), 'cafe-menu');
  for (const bad of ['', '🎉🎉', '../..', '!!!']) assert.equal(nameSlug(bad), '', bad);
});

test('topics, people, letters and categories with other scripts are saved; bills, money, snooze and deadlines behave', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, { ...seed, 'reminders.md': '# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note | Id | Repeat |\n|---|---|---|---|---|---|---|---|\n| 2027-01-24 | Rent | other | manual | open | | rent | monthly |\n' });
  const app = await startApp({ csrfToken: TOKEN, dataDir: t.dataDir, rootDir: t.rootDir, today: TODAY });
  const send = (path, fields) => post(app.port, path, Object.entries(fields));
  const read = (p) => readFileSync(join(t.dataDir, p), 'utf8');
  try {
    // T9 and T2: the typed new name wins over the list
    let r = await send('/learn/new', { question: 'What?', answer: 'This.', topic: 'sql', newTopic: 'தமிழ் இலக்கணம்' });
    assert.equal(r.status, 303, r.body);
    assert.match(read(`learning/topics/${nameSlug('தமிழ் இலக்கணம்', 40)}.md`), /# Topic: தமிழ் இலக்கணம்/);
    assert.equal(readdirSync(join(t.dataDir, 'learning', 'topics')).length, 2);
    r = await send('/people/new', { name: 'أحمد', relation: 'friend' });
    assert.equal(r.status, 303, r.body);
    r = await send('/expenses/category', { name: 'பால்', match: '' });
    assert.equal(r.status, 303, r.body);
    assert.match((await get(app.port, '/expenses/budgets')).body, /பால்/);
    r = await send('/letters/new', { sender: '市役所', subject: 'Tax', deadline: '2026-12-01', action: '', remind: '1' });
    assert.equal(r.status, 303, r.body);
    assert.match(decodeURIComponent(r.to), /deadline has passed/);
    assert.match((await get(app.port, r.to)).body, /Overdue by 8 days/);
    // T5
    r = await send('/expenses/new', { date: TODAY, amount: '-5', currency: 'EUR', merchant: 'Shop', category: '', note: '' });
    assert.equal(r.status, 303, 'a minus amount is money back');
    assert.match(decodeURIComponent(r.to), /Added money back from Shop/);
    // T8
    const bill = { name: 'Phone', amount: '10', currency: 'EUR', every: 'month', next: '2026-12-20', category: '' };
    assert.equal((await send('/expenses/bills/new', bill)).status, 303);
    r = await send('/expenses/bills/new', bill);
    assert.equal(r.status, 400);
    assert.match(r.body.split('id="bill-form"')[0].split('<ul class="doc-list">')[0], /Phone is in your list already/);
    // T6
    r = await send('/reminders/snooze/rent', { when: 'week' });
    assert.equal(r.status, 303, r.body);
    assert.match(read('reminders.md'), /\| 2027-01-31 \| Rent \|/);
    assert.equal((await send('/reminders/snooze/rent', { when: 'week', date: '2026-12-29' })).status, 400);
  } finally { await app.close(); }
});
