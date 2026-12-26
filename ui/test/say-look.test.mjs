// How the "Check and save" page sits: what a browser walk found. Plain data in, no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkPage } from '../src/pages/say-check.mjs';

const css = readFileSync(new URL('../static/components.css', import.meta.url), 'utf8');
const data = (more = {}) => ({
  kind: 'interview', runId: 'run', csrf: 'c', seen: 's', today: '2026-12-26', back: ['/career', 'Back to Next up'], said: 'x',
  job: { num: 1, company: 'Example Co', role: 'Baker' }, understood: null, values: {}, filled: [], ...more,
});
const page = (more) => checkPage(data(more)).body.__html;

test('the link box and the reminder text take a whole row, so a long one is not cut to a column', () => {
  assert.match(css, /\.say-fields > div:has\(input\[name="where"\]\), \.say-fields > div:has\(input\[name="what"\]\) \{ grid-column: 1 \/ -1; \}/);
});

test('Cancel says it was pressed on the page itself, so "You did not add it." can be shown', () => {
  assert.match(page(), /<button type="submit" class="btn btn-quiet" name="stay" value="1" formaction="\/tasks\/skip\/run" formnovalidate>Cancel<\/button>/);
  const pick = page({ pick: [{ on: 'abc', date: '2026-12-29', time: '15:00', round: '' }] });
  assert.match(pick, /action="\/tasks\/skip\/run">[\s\S]*?<button type="submit" class="btn btn-quiet" name="stay" value="1">Cancel<\/button>/);
});
