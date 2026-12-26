// The two boxes that take an interview in one sentence: on a job's page and on Next up, in both looks.
// All data is made up, in temporary folders. No AI is ever started.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { sayBox } from '../src/pages/say-box.mjs';
import { setModule, MODULE_KEYS } from '../src/modules.mjs';

const TOKEN = 'a'.repeat(64);
const NOTE = 'Claude only fills in a draft. Nothing is saved until you press Save.';
const ANTHROPIC = 'Job hunt stays with Claude, so what you send goes to Anthropic.';
const HEAD = '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n';
const row = (n, company, status, notes = '') => `| ${n} | 2026-12-01 | ${company} | Baker | 4.2/5 | ${status} | ❌ | | ${notes} |`;
const ROWS = [row(1, 'Example Co', 'Interview', 'interview booked 2026-12-29 14:00'), row(2, 'Sample Ltd', 'Applied'), row(3, 'Waiting Co', 'Interview'), row(4, 'Twin One', 'Applied'), row(4, 'Twin Two', 'Applied')];

async function world(t, look, { ready = true, rows = ROWS } = {}) {
  const temp = makeTemp();
  t.after(temp.cleanup);
  writeFiles(temp.dataDir, rows.length ? { 'career/data/applications.md': `${HEAD}${rows.join('\n')}\n` } : {});
  for (const k of MODULE_KEYS) setModule(temp.dataDir, k, true);
  // The test runner's own program stands for an installed Claude. Nothing on a GET runs it.
  const claudePath = ready ? process.execPath : join(temp.dataDir, 'no-claude');
  const app = await startApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, csrfToken: TOKEN, today: '2026-12-26', look, modules: null, claudeFind: { claudePath } });
  t.after(() => app.close());
  return async (path) => (await get(app.port, path)).body.replace(/[\uFDD0\uFDD1]/g, '');
}
const boxOf = (body) => /<section class="ask-box say-box">[\s\S]*?<\/section>/.exec(body)?.[0];
const cardOf = (body) => body.slice(body.indexOf('id="interview-date"'));

for (const look of ['classic', 'route']) {
  test(`${look}: the box on a job's page, above the dates, with the boxes by hand in a fold`, async (t) => {
    const page = await world(t, look);
    const body = await page('/career/applications/1');
    const box = boxOf(body);
    assert.ok(box, 'no box');
    assert.match(box, /<form method="post" action="\/tasks\/ask" class="stack-form ask-form">/);
    assert.ok(box.includes(`name="csrf" value="${TOKEN}"`));
    assert.match(box, /<input type="hidden" name="tab" value="interview"><input type="hidden" name="n" value="1">/);
    assert.match(box, /<label for="say-interview">Say or type the interview<\/label>\s*<input id="say-interview" class="private" name="text" type="text" maxlength="1000" placeholder="Tuesday at 3, second round, on Zoom">/);
    assert.match(box, /data-speak="say-interview"/);
    assert.match(box, /<button type="submit" class="btn btn-primary ask-send">Ask<\/button>/);
    assert.ok(box.includes(NOTE));
    assert.doesNotMatch(box, /class="chip|OpenAI|Anthropic/);
    assert.match(body, /\/static\/speak\.js/);
    const card = cardOf(body);
    assert.ok(card.indexOf('say-box') < card.indexOf('class="list-row cal-item"'), 'the box is on top');
    assert.match(card, /<details class="fold"><summary>Fill in the boxes instead<\/summary><form method="post" action="\/career\/do\/interview-date"/);
    assert.doesNotMatch(card, /Add another interview date|Add an interview date/);
  });

  test(`${look}: a job waiting for its date has the form in the fold too; an empty send is said`, async (t) => {
    const page = await world(t, look);
    assert.match(cardOf(await page('/career/applications/3')), /<summary>Fill in the boxes instead<\/summary>/);
    assert.match(boxOf(await page('/career/applications/3?ask=empty')), /Please type what you want first\./);
    assert.doesNotMatch(boxOf(await page('/career/applications/3?ask=<b>')), /<b>|Please type/);
  });

  test(`${look}: a number used by two jobs has no box`, async (t) => {
    const body = await (await world(t, look))('/career/applications/4');
    assert.doesNotMatch(body, /say-box|Fill in the boxes instead/);
  });

  test(`${look}: Next up has the card with the company box and no job number`, async (t) => {
    const body = await (await world(t, look))('/career');
    assert.match(body, /<section class="card" id="add-interview"><h2[^>]*>Add an interview<\/h2>\s*<section class="ask-box say-box">/);
    const box = boxOf(body);
    assert.match(box, /<label for="say-interview">Say or type the interview, with the company<\/label>/);
    assert.match(box, /placeholder="Interview with Example Co on Tuesday at 3"/);
    assert.match(box, /<button type="submit" class="btn btn-secondary ask-send">Ask<\/button>/);
    assert.match(box, /name="tab" value="interview">/);
    assert.doesNotMatch(box, /name="n"/);
    assert.equal(body.split('say-box').length, 2, 'one box');
  });

  test(`${look}: no job, no card on Next up`, async (t) => {
    const body = await (await world(t, look, { rows: [] }))('/career');
    assert.doesNotMatch(body, /add-interview|say-box/);
  });

  test(`${look}: without Claude there is no box and the card is as before`, async (t) => {
    const page = await world(t, look, { ready: false });
    for (const path of ['/career', '/career/applications/1', '/career/applications/3']) {
      assert.doesNotMatch(await page(path), /say-box|add-interview|Fill in the boxes instead|\/tasks\/ask[^]*name="tab" value="interview"/, path);
    }
    assert.match(cardOf(await page('/career/applications/1')), /Add another interview date/);
  });
}

const ctxOf = (runs) => ({ csrf: TOKEN, dataDir: '/nowhere', claudeFind: { claudePath: process.execPath }, runs });
const codex = { ai: { id: 'codex' } };

test('Codex chosen: the box stays with Claude and says who receives the words', () => {
  const box = String(sayBox(ctxOf({ check: (kind) => (kind === 'reminder-draft' ? codex : { ai: { id: 'claude' } }) })).__html);
  assert.ok(box.includes(`${NOTE} ${ANTHROPIC}`), box);
  assert.match(box, /<label for="say-interview">/);
});

test('no box when the interview task cannot start', () => {
  assert.equal(sayBox(ctxOf({ check: () => ({ error: 'The settings file cannot be read.' }) })), '');
  assert.equal(sayBox(ctxOf(undefined)), '');
});
