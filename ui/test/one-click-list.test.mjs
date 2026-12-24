// The Apply for me tab: the box and the list of jobs, so a stopped job can be found again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { makeTemp } from './helpers.mjs';
import { createOneClickStore } from '../src/data/one-click-store.mjs';
import { render } from '../src/pages/career-one-click-list.mjs';
import { careerCurrent, careerPage } from '../src/shell.mjs';
import { oneClickForm } from '../src/pages/career-ai-forms.mjs';

const text = (oneClick) => render({ csrf: 'tok', oneClick }).body.__html;

test('Apply for me is a visible tab, not inside More, and its pages mark it', () => {
  const bar = careerPage('/career', { title: 'x' }).body.__html;
  assert.ok(bar.indexOf('href="/career/one-click"') > 0 && bar.indexOf('href="/career/one-click"') < bar.indexOf('<details class="more'));
  assert.equal(careerCurrent('/career/one-click'), '/career/one-click');
  assert.equal(careerCurrent('/career/one-click/20261213-101500-ab12cd34'), '/career/one-click');
  assert.match(text({ list: () => [], active: () => null }), /href="\/career\/one-click" aria-current="page"/);
});

test('no jobs: the box and a plain sentence', () => {
  const h = text({ list: () => [], active: () => null });
  assert.match(h, /action="\/career\/do\/paste-jobs"/);
  assert.match(h, /No jobs yet/);
});

test('every job links to its page with its state, newest first, and text is escaped', () => {
  const temp = makeTemp();
  try {
    let t = Date.parse('2026-12-13T10:00:00Z');
    const store = createOneClickStore({ stateDir: join(temp.dataDir, 'ui-state'), now: () => new Date(t += 60_000) });
    const a = store.create({ url: 'https://example.com/jobs/1', company: 'Acme <b>Example</b>', title: 'Engineer' });
    store.update(a.id, { status: 'stopped', score: 3.8 });
    const b = store.create({ url: 'https://jobs.example.com/2' });
    store.update(b.id, { status: 'waiting' });
    const h = text(store);
    assert.ok(h.indexOf(`/career/one-click/${b.id}`) < h.indexOf(`/career/one-click/${a.id}`));
    assert.match(h, /Acme &lt;b&gt;Example/);
    assert.match(h, /Stopped/);
    assert.match(h, /Open and try again/);
    assert.match(h, /Score 3\.8 out of 5/);
    assert.match(h, /jobs\.example\.com/);
    assert.match(h, /Waiting for you/);
    assert.doesNotMatch(h, /one-click-start/, 'an active job blocks a second start');
  } finally { temp.cleanup(); }
});

test('a list that cannot be read is one plain sentence, never an error page', () => {
  for (const oc of [undefined, null, { list: () => { throw new Error('x'); }, active: () => null }]) assert.match(text(oc), /could not be read right now/);
});

test('labels: a waiting job is announced as waiting, with Continue, on the list and on Today', () => {
  const temp = makeTemp();
  try {
    const store = createOneClickStore({ stateDir: join(temp.dataDir, 'ui-state') });
    const a = store.create({ url: 'https://jobs.example.com/3' });
    store.update(a.id, { status: 'waiting' });
    const h = text(store);
    assert.match(h, /<h2>Waiting for you<\/h2>/);
    assert.match(h, /A job is waiting for you\./);
    assert.doesNotMatch(h, /running now/i);
    const box = oneClickForm({ csrf: 'x', job: store.get(a.id) }).__html;
    assert.match(box, /A job is waiting for you\./);
    assert.match(box, />Continue it</);
    assert.match(box, /action="\/career\/do\/paste-jobs"/); // the box stays open for a new list
    store.update(a.id, { status: 'running' });
    assert.match(text(store), /<h2>Running now<\/h2>/);
    assert.match(oneClickForm({ csrf: 'x', job: store.get(a.id) }).__html, /A job is running now\./);
  } finally { temp.cleanup(); }
});
