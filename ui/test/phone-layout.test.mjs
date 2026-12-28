// Phone layout (project/specs/iphone.md, "Phone problems", 1 to 6). Markup and style rules, against a temp data folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';

const css = (name) => readFileSync(new URL(`../static/${name}.css`, import.meta.url), 'utf8');
// The text of every @media block with this condition.
function media(name, condition) {
  const text = css(name);
  const out = [];
  for (let at = text.indexOf(`@media ${condition} {`); at >= 0; at = text.indexOf(`@media ${condition} {`, at + 1)) {
    let depth = 0;
    let end = text.indexOf('{', at);
    for (; end < text.length; end += 1) {
      if (text[end] === '{') depth += 1;
      if (text[end] === '}') { depth -= 1; if (!depth) break; }
    }
    out.push(text.slice(at, end + 1));
  }
  return out.join('\n');
}
const PHONE = '(max-width: 767px)';
const FRESH = { claudeFound: false, claudeState: null, cvExists: false, doctor: null, apply: null, example: [], portalsExists: false, rulesExist: false };

test('Home: a narrow screen gets one short line to the full Getting ready list, a wide screen keeps the card', async () => {
  for (const look of ['classic', 'route']) {
    const f = makeFakeRoot();
    const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, gettingReadyFacts: async () => FRESH, look });
    try {
      const { body } = await get(app.port, '/');
      assert.match(body, /class="card gr-card safe"/, look);
      const line = body.match(/<a class="card gr-line safe" href="\/getting-ready">([\s\S]*?)<\/a>/);
      assert.ok(line, look);
      assert.match(line[1], /0 of 11 done/);
      assert.doesNotMatch(line[1], /Mac/);
    } finally { await app.close(); }
  }
  assert.match(css('life'), /^\.gr-line \{ display: none;/m);
  assert.match(media('life', PHONE), /\.gr-card:not\(\.gr-ready\) \{ display: none; \}/);
  assert.match(media('life', PHONE), /\.gr-line \{ display: flex; \}/);
});

test('Expenses tabs wrap on the narrowest screens', () => {
  const life = css('life');
  const wrap = '@media (max-width: 400px) { .exp-sec { flex-wrap: wrap; } .exp-sec .more { margin-left: auto; } }';
  assert.ok(life.includes(wrap));
  assert.ok(life.indexOf(wrap) > life.lastIndexOf('flex-wrap: nowrap; } .exp-sec'), 'comes after the rule it replaces');
});

test('on a phone the title, back and Home links are 44 px high', () => {
  const block = media('life', PHONE);
  assert.match(block, /a\.doc-title, a\.topic-answers, a\.note-topic, a\.back, \.page-head \.back, \.today-links a, \.setup-banner a \{ display: inline-flex; align-items: center; min-height: var\(--hit\);/);
  assert.match(media('route-focus', PHONE), /\.rf-next-up \.setup-banner a \{[^}]*min-height: var\(--hit\)/);
});

test('the pages fill an iPhone screen and keep clear of the notch and the bottom edge', async () => {
  for (const look of ['classic', 'route']) {
    const app = await startApp({ look });
    try {
      assert.match((await get(app.port, '/')).body, /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/, look);
    } finally { await app.close(); }
  }
  for (const side of ['top', 'left', 'right']) {
    assert.match(media('route', PHONE), new RegExp(`safe-area-inset-${side}`), `route phone ${side}`);
    assert.match(css('base'), new RegExp(`safe-area-inset-${side}`), `classic ${side}`);
  }
  assert.match(media('base', PHONE), /\.bottombar \{[^}]*safe-area-inset-bottom/);
});

test('on a phone, form fields are 16 px so Safari does not zoom, and a job page table wraps', () => {
  assert.match(media('life', PHONE), /\.rem-snooze select, \.rem-snooze input \{ font-size: 1rem; \}/);
  assert.match(media('life', PHONE), /\.career-main \.section > \.table-wrap td \{ overflow-wrap: anywhere; \}/);
});

test('a one word name in a phone link wraps instead of being cut off', () => {
  assert.match(media('life', PHONE), /a\.doc-title,[^{}]*\.setup-banner a \{[^}]*overflow-wrap: anywhere;[^}]*\}/);
});

test('the topic link on Notes is in the 44 px rule, and a long topic name wraps in the table at tablet widths', async () => {
  const f = makeFakeRoot();
  mkdirSync(join(f.dataDir, 'notes'), { recursive: true });
  writeFileSync(join(f.dataDir, 'notes', 'index.md'), '| Topic | What it is | Folder | Last note | Group | Status |\n|---|---|---|---|---|---|\n| Balcony garden | Made up. | balcony-garden | 2026-12-26 | Personal | Idea |\n');
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root });
  try {
    assert.match((await get(app.port, '/notes')).body, /<a class="note-topic" href="\/notes\/balcony-garden">Balcony garden<\/a>/);
  } finally { await app.close(); }
  assert.match(media('life', '(max-width: 1099px)'), /a\.note-topic \{ overflow-wrap: anywhere; \}/);
});

test('on a phone the classic status list is 16 px and the job page buttons keep their words whole', () => {
  assert.match(media('life', PHONE), /\.row-action select \{ font-size: 1rem; \}/);
  assert.match(media('route-focus', PHONE), /\.rf-parts \.btn \{[^}]*padding-inline: \.25rem;[^}]*\}/);
});
