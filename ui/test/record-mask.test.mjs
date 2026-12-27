// "Hide private" on a topic page: the app's own words about a recording and a list still to choose from stay readable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the line that says what happened to the recording is one of the app\'s own words', () => {
  assert.match(read('../src/pages/notes-forms.mjs'), /class="record-state safe" data-record="state"/);
  assert.match(read('../static/base.css'), /\.private-page :is\([^)]*\.safe\)/);
});

test('a required list with nothing chosen is readable while masked; typed words stay hidden', () => {
  const rule = read('../static/base.css').split('\n').find((l) => l.includes('select:required:invalid'));
  assert.match(rule, /html\[data-mask="on"\] \.private-page select:required:invalid \*/);
  assert.match(rule, /filter: none; -webkit-text-fill-color: currentcolor !important; text-shadow: none !important/);
  assert.match(rule, /:is\(select, input\[type="date"\], input\[type="file"\]\):required:invalid,/);
  assert.doesNotMatch(rule, /text"|textarea/);
});

// Every text speak.js writes there is the app's own, also the errors its server sends.
test('the Speak status line is readable while masked, before and after a text is written', () => {
  assert.match(read('../src/pages/speak.mjs'), /class="speak-status safe" data-speak-part="status"/);
  assert.match(read('../static/speak.js'), /status\.className = `speak-status safe\$/);
});
