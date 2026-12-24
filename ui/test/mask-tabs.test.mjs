// "Hide private details": every tab of made-up data is opened and nothing made up may be readable.
// "Readable" follows the list in static/base.css: on a personal page only the app's own headings, buttons, labels and notes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hideHeadings } from '../src/safe-headings.mjs';
import { readable } from './readable.mjs';
import { get, makeTemp, startApp, writeFiles, TODAY } from './helpers.mjs';

const MADE_UP = /Zorvina|Quillby|zzcousin|zzlikes|zzgift|Zzrent|Zzbill|Zzcall|zzstands|zzpoint|Zzmarket|4,?321[.,]99|Zzoffice|Zzsubject|zzgoal|Zzquestion|zzanswer|zztopic|Zzfriend|1991|14 March/i;
const FILES = {
  'people/people.md': `| Name | Relation | Birthday | Notes | Gift ideas | Last contact |\n|---|---|---|---|---|---|\n| Zorvina Quillby | zzcousin | 14 March 1991 | zzlikes tea | zzgift scarf | 2026-11-01 |\n| Zzfriend | zzcousin | ${TODAY.slice(5)} | zzlikes | | |\n`,
  'reminders.md': `# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note | Id | Repeat | Link |\n|---|---|---|---|---|---|---|---|---|\n| 2026-12-01 | Zzrent to pay | other | manual | open | zzpoint | 2026-12-01-zzrent | | |\n| ${TODAY} | Zzbill Zzmarket | expenses | manual | open | | ${TODAY}-zzbill | monthly | |\n\n## Done\n\n| Due | What | Module | Done on | Note | Id | Repeat | Link | Source |\n|---|---|---|---|---|---|---|---|---|\n| 2026-11-30 | Zzcall done | other | 2026-11-30 | zzpoint | 2026-11-30-zzcall | | | manual |\n`,
  'notes/index.md': '# Notes\n\n| Topic | What it is | Folder | Last note | Group | Status |\n|---|---|---|---|---|---|\n| Zztopic | zzstands here | zz-one | 2026-12-01 | Personal | Discussing |\n',
  'notes/zz-one/notes.md': '# Zztopic\n\n## Where it stands\nzzstands now.\n\n## Open points\n- zzpoint one\n\n## People\n- Zorvina\n\n## Notes\n\n### 2026-12-01 Zzcall with Quillby\nzzpoint body.\n',
  'notes/zz-one/2026-12-02-zzcall-two.md': '# Zzcall two\n\n## Summary\nzzstands summary.\n\n## My action points\n- zzpoint act\n',
  'letters/register.md': `| Received | Sender | Subject | Ref no. | Action | Deadline | Status | File |\n|---|---|---|---|---|---|---|---|\n| 2026-12-01 | Zzoffice | Zzsubject | 1 | zzpoint reply | ${TODAY} | open | originals/a.md |\n`,
  'expenses/transactions.csv': `date,amount,currency,category,merchant,note,source\n${TODAY},4321.99,EUR,Food,Zzmarket,zzpoint,manual\n`,
  'expenses/recurring.md': '# Recurring\n\n- Zzbill, 4321.99 EUR monthly\n',
  'expenses/owed.csv': `id,date,person,what,amount,currency,direction,status,paid\n1,${TODAY},Zorvina,Zzbill,4321.99,EUR,owed_to_me,open,\n`,
  'learning/index.md': '# Learning index\n\n## Topics\n| Topic | Level | Notes |\n|---|---|---|\n| Zztopic | basics | zzpoint |\n\n## Questions\n| Question | Topic | Next review |\n|---|---|---|\n| Zzquestion here | Zztopic | 2026-12-09 |\n',
  'learning/topics/zz-one.md': '# Topic: Zztopic\nWhy it matters: zzgoal\n\n## Notes\nzzpoint note.\n',
  'learning/questions/zz-one.md': '# Zztopic\n\n## Zzquestion here\nzzanswer text.\n',
  'ui-state/runs/20261209-101500-ab12cd34/meta.json': JSON.stringify({ id: '20261209-101500-ab12cd34', kind: 'people-ask', lane: 'claude', label: 'Ask about Zorvina zzgoal', params: {}, status: 'done', createdAt: `${TODAY}T08:00:00Z`, endedAt: `${TODAY}T08:01:00Z`, message: 'zzanswer for **Quillby**' }),
};
// Headings of every level, a bill, a topic, a letter and every kind of Ask result.
const deep = '# Zzquestion one\n\n## Zzquestion two\n\n### Zzquestion three\n\n#### Zzquestion four\n\n##### Zzquestion five\n\n###### Zzquestion six\n\nzzanswer body.\n';
const run = (id, kind, params, files) => Object.fromEntries([['meta.json', JSON.stringify({ id, kind, lane: 'claude', label: `Ask zzgoal ${id}`, params, status: 'done', createdAt: `${TODAY}T08:00:00Z`, endedAt: `${TODAY}T08:01:00Z` })], ...Object.entries(files)]
  .map(([name, text]) => [`ui-state/runs/${id}/${name}`, text]));
const row = { date: TODAY, cents: 432199, currency: 'EUR', merchant: 'Zzmarket', note: 'zzpoint', category: '' };
const ID = (n) => `2026120${n}-090000-ab12cd3${n}`;
Object.assign(FILES, {
  'learning/topics/databases.md': `# Topic: Zztopic base\nWhy it matters: zzgoal\n\n## Notes\n\n### Zzquestion note heading\nzzpoint.\n\n#### Zzquestion deeper\nzzpoint.\n`,
  'learning/questions/databases.md': '# Zztopic base\n\n### Q: Zzquestion about indexes\nzzanswer.\n\n### Q: Zzquestion about joins\nzzanswer.\n',
  'expenses/recurring.md': '# Recurring\n\n| Id | Name | Amount | Currency | Every | Next | Category |\n|---|---|---|---|---|---|---|\n| miete | Zzbill miete | 4321.99 | EUR | monthly | 2026-12-28 | |\n\n- Zzbill miete, 4321.99 EUR monthly\n',
}, run(ID(1), 'expense-ask', { text: 'Zzmarket zzgoal' }, { 'result.json': JSON.stringify({ title: 'Zzmarket 4321.99', rows: [row], owe: [{ name: 'Zorvina', way: 'lent', cents: 432199, currency: 'EUR', date: TODAY, note: 'zzpoint' }], recurring: { name: 'Zzbill', cents: 432199, currency: 'EUR', every: 'monthly', next: TODAY, category: '' } }) }),
  run(ID(2), 'expense-ask', { text: 'how much at Zzmarket' }, { 'result.json': JSON.stringify({ answer: { title: 'Zzmarket this year', figure: '4321.99 EUR', text: 'zzanswer', bars: [{ label: 'Zzmarket', value: 4321.99 }] } }) }),
  run(ID(3), 'people-ask', { text: 'Zorvina likes zzlikes' }, { 'result.json': JSON.stringify({ change: { person: '', name: 'Zorvina Quillby', relation: 'zzcousin', birthday: '14 March', note: 'zzlikes', gift: 'zzgift' } }) }),
  run(ID(4), 'people-ask', { text: 'ideas for Zorvina zzgoal' }, { 'result.json': JSON.stringify({ ideas: ['zzgift one'], person: 'zorvina-quillby', intro: 'zzanswer' }) }),
  run(ID(5), 'learn-ask', { text: 'Zzquestion explain' }, { 'result.json': JSON.stringify({ answer: { title: 'Zzquestion explained', answer: deep, sources: 'zzpoint', topic: '', newTopic: 'Zztopic new', questions: [{ q: 'Zzquestion q', a: 'zzanswer' }] } }) }),
  run(ID(6), 'learn-ask', { text: 'quiz', topic: 'databases' }, { 'result.json': JSON.stringify({ quiz: { topic: 'databases', intro: 'zzanswer', questions: [{ q: 'Zzquestion new', a: 'zzanswer' }] } }) }),
  run(ID(7), 'notes-ask', { topic: 'zz-one', question: 'Zzquestion about Quillby', text: 'Zzquestion about Quillby' }, { 'answer.md': deep }),
  run(ID(9), 'people-ask', { text: 'add Zorvina zzgoal' }, { 'result.json': JSON.stringify({ ask: 'Which one?', options: ['zzcousin', 'friend'] }) }),
  { 'ui-state/runs/20261130-090000-ab12cd30/meta.json': JSON.stringify({ id: '20261130-090000-ab12cd30', kind: 'reminder-draft', lane: 'claude', label: 'Reminders: Zzrent', params: { text: 'Zzrent reminder' }, status: 'cancelled', createdAt: `${TODAY}T07:00:00Z` }) },
  run(ID(8), 'letter-ask', { id: '2026-12-01-zzoffice', question: 'Zzquestion to Zzoffice', text: 'Zzquestion to Zzoffice' }, { 'answer.md': deep }));

const RESULTS = ['/people/earlier-questions', '/reminders/earlier-questions', '/people/earlier-questions?item=zorvina-quillby', '/notes/earlier-questions', `/expenses/ask/${ID(1)}`, `/expenses/ask/${ID(2)}`, `/people/ask/${ID(3)}`, `/people/ask/${ID(3)}?change=1`, `/people/ask/${ID(4)}`, `/learn/ask/${ID(5)}`, `/learn/ask/${ID(6)}`,
  `/notes/zz-one/answer/${ID(7)}`, `/letters/answer/${ID(8)}`, `/people/ask/${ID(9)}`];
const MUST_OPEN = [...RESULTS, '/expenses/bills/miete', '/learn/databases', '/letters/2026-12-01-zzoffice', '/notes/zz-one'];
const PAGES = [...RESULTS, '/expenses/bills/miete', '/learn/databases', '/letters/2026-12-01-zzoffice', '/', '/people', '/reminders', '/notes', '/notes/zz-one', '/notes/zz-one/2026-12-02-zzcall-two', '/letters', '/expenses', '/expenses/bills', '/expenses/owed', '/expenses/all', '/learn', '/learn/zz-one', '/tasks'];

test('masked: no made-up name, text or amount is readable on any tab', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, FILES);
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const extra = new Set();
    const leaks = [];
    const open = async (path) => {
      const r = await get(app.port, path);
      if (r.status !== 200) return '';
      assert.match(r.body, /class="page[^"]* private-page\b/, path);
      const found = readable(r.body).split('\n').filter((l) => MADE_UP.test(l));
      if (found.length) leaks.push(`${path}: ${found.join(' | ').replace(/\s+/g, ' ')}`);
      return r.body;
    };
    for (const p of PAGES) {
      const body = await open(p);
      for (const m of body.matchAll(/href="(\/(?:people|reminders|notes|letters|expenses|learn)\/[^"#?]*)/g)) if (!m[1].startsWith('/static')) extra.add(m[1]);
    }
    for (const p of [...extra].filter((x) => !PAGES.includes(x)).slice(0, 80)) await open(p);
    for (const p of MUST_OPEN) assert.match(await open(p), MADE_UP, p);
    assert.deepEqual(leaks, []);
    // the made-up data really is on the pages
    for (const [p, word] of [['/people', 'Zorvina'], ['/reminders', 'Zzrent'], ['/notes', 'Zztopic'], ['/letters', 'Zzoffice'], ['/expenses', 'Zzmarket'], ['/tasks', 'zzgoal']]) assert.match((await get(app.port, p)).body, new RegExp(word), p);
  } finally { await app.close(); t.cleanup(); }
});

test('the style and script do what the list above says', () => {
  const css = readFileSync(new URL('../static/base.css', import.meta.url), 'utf8');
  assert.ok(css.includes(':is(h1, h2, h3, h4, nav, button, .btn, label, legend, th, summary, .note, .empty, .safe, svg)'));
  const js = readFileSync(new URL('../static/mask.js', import.meta.url), 'utf8');
  assert.match(js, /document\.title = on \? 'Ownbuddy'/);
  assert.match(js, /main \[title\]/);
  assert.ok(css.includes(':is(.chip, .md, .report, .preview, .confirm h2, .confirm h3)') && css.includes('.detail-page .check'));
});

test('headings: every one that is not the app\'s own is hidden, at every level', () => {
  for (let n = 1; n <= 6; n += 1) {
    assert.equal(hideHeadings(`<h${n}>Zzbill miete</h${n}>`), `<h${n} class="private">Zzbill miete</h${n}>`);
    assert.equal(hideHeadings(`<h${n} class="x">Zzbill</h${n}>`), `<h${n} class="private x">Zzbill</h${n}>`);
    assert.equal(hideHeadings(`<h${n}>Ask Claude</h${n}>`), `<h${n}>Ask Claude</h${n}>`);
  }
  assert.doesNotMatch(hideHeadings('<h2>Needs you (3)</h2><h2>Friends &amp; family</h2>'), /private/);
});
