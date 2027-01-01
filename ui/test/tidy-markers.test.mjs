// The marker mistakes two small Ollama models really made (28 December 2026), with made-up letters and notes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tidyMarkers } from '../src/run/text-answers.mjs';
import { parseLetterResult } from '../src/run/run-kinds/letter-read.mjs';
import { parseSummaryResult } from '../src/run/run-kinds/notes-sum.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';

const LETTER = '{"sender":"Example Water Works","subject":"Yearly bill","ref":"000-EXAMPLE","received":"2026-12-21","deadline":"2027-01-15","action":"Pay 84.20 euros {once}","reminder":""}';
const BODY = '## In short\n- A bill for water.\n\n<<letter:end>>';
const GOOD = `<<letter:json>>${LETTER}\n<<letter:start>>\n${BODY}`;

test('a letter with a broken marker line is read, with the same facts', () => {
  const want = parseLetterResult(GOOD);
  assert.equal(want.error, undefined);
  for (const broken of [`<<letter:json>${LETTER}\`\n<<letter:start>>\n${BODY}`, `<<letter:json>${LETTER}<<letter:start>>\n${BODY}`, `<<letter:json>>${LETTER}>\n<<letter:start>>\n${BODY}`]) {
    assert.ok(parseLetterResult(broken).error);
    assert.deepEqual(parseLetterResult(tidyMarkers(broken)), want);
    assert.equal(parseLetterResult(tidyMarkers(broken.replaceAll('\n', '\r\n'))).error, undefined); // Windows line ends
  }
});

test('a summary with a stray mark after it is read', () => {
  const text = '<<summary:json>>{"stands":"You use Example Host.","decisions":["Use Example Host (2026-12-01)"],"open":[{"text":"buy the domain","new":true}]}`';
  const kind = RUN_KINDS['notes-sum'];
  assert.ok(kind.finalize({ text }, {}).error);
  assert.equal(kind.finalize({ text: tidyMarkers(text) }, {}).error, undefined);
});

test('a decision written as an object is kept, with its date once', () => {
  const sum = (decisions) => parseSummaryResult(`<<summary:json>>${JSON.stringify({ stands: 'x', decisions, open: [] })}`).decisions;
  assert.deepEqual(sum(['As asked (2026-12-20)', { text: 'Example Kitchens', date: '2026-12-20' }, { text: 'Paid 2026-12-21', date: '2026-12-21' }, { text: 'No date' }, { date: '2026-12-20' }, null]),
    ['As asked (2026-12-20)', 'Example Kitchens (2026-12-20)', 'Paid 2026-12-21', 'No date']);
});

test('a right answer, a cut answer, and words after the object stay as they are', () => {
  for (const same of [GOOD, '', 'no marker', `<<letter:json>${LETTER.slice(0, 60)}`, `<<letter:json>${LETTER} and more words`, `I would write <<letter:json>${LETTER}\``]) assert.equal(tidyMarkers(same), same);
});

test('a very long run of spaces does not hold up the app', () => {
  const t = Date.now();
  for (const end of ['z', '`', '']) tidyMarkers(`<<letter:json>{}${' '.repeat(150000)}${end}`);
  tidyMarkers(`${' '.repeat(150000)}<<letter:json>{}`);
  assert.ok(Date.now() - t < 3000);
});
