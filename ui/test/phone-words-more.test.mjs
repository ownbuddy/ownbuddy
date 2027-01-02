// What QA found on a phone in round 2 (2 January).
import './guard-env.mjs';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fromPhone } from '../src/phone/request.mjs';
import { SIGNED_OUT as CODEX_OUT } from '../src/run/providers/codex.mjs';
import { actions as AI } from '../src/actions/ai-app.mjs';
import * as COPILOT from '../src/run/providers/copilot-words.mjs';
import { problemPage } from '../src/pages/problem.mjs';
import { CANNOT_LOCK, NOT_FOUND } from '../src/run/providers/codex.mjs';
import { CANNOT } from '../src/data/voice.mjs';
import { createOneClickStore } from '../src/data/one-click-store.mjs';
import { createPasteStore } from '../src/data/paste-store.mjs';
import { fakeRuns } from './reach-world.mjs';
import { both, world, main, HERE } from './phone-words-world.mjs';

const note = /<p class="note">Do this on your Mac\.<\/p>/g;
const notes = (body) => (body.match(note) ?? []).length;

const onPhone = (work) => fromPhone.run(true, work);

test('round 2, 1: ready jobs without an apply button and a paused queue without Resume say Do this on your Mac', async (t) => {
  let ids;
  const s = await world(t, 'paste', (dataDir) => {
    const store = createPasteStore({ stateDir: join(dataDir, 'ui-state') });
    ids = Object.fromEntries(store.list().map((l) => [l.status, l.id]));
    store.update(ids.applying, { paused: true });
  });
  for (const status of ['review', 'applying']) {
    const [phone, mac] = [main(await s.phone(`/career/paste/${ids[status]}`)), main(await s.mac(`/career/paste/${ids[status]}`))];
    assert.equal(notes(phone), 1, status);
    assert.equal(notes(mac), 0, status);
    assert.doesNotMatch(phone, /Apply for me<\/button>|Resume the queue|Waiting jobs can be moved|type="checkbox"|[Tt]icked|Tick one/);
  }
  assert.match(await s.mac(`/career/paste/${ids.review}`), /Ticked for you[\s\S]*name="pick"/);
  assert.match(await s.mac(`/career/paste/${ids.applying}`), /Resume the queue/);
});

test('round 2, 2: Apply for me pages that wait for the Mac say so, and the filled one names the Mac', async (t) => {
  const s = await world(t, 'oneclick');
  const jobs = createOneClickStore({ stateDir: join(s.temp.dataDir, 'ui-state') }).list();
  assert.ok(['check', 'low'].every((ask) => jobs.some((j) => j.ask === ask)) && jobs.some((j) => j.status === 'filled'));
  for (const job of jobs) {
    const body = main(await s.phone(`/career/one-click/${job.id}`));
    assert.equal(notes(body), 1, job.company);
    assert.equal(notes(main(await s.mac(`/career/one-click/${job.id}`))), 0, job.company);
    if (job.status !== 'filled') continue;
    assert.match(body, /The form is open on your Mac\./);
    assert.doesNotMatch(body, /open window|Closed the window/);
  }
});

test('round 2, 3: the paste box on a phone promises a score, not a filled form', async (t) => {
  for (const look of ['classic', 'route']) {
    const s = await both(t, { look });
    for (const path of ['/career', '/career/one-click']) {
      const body = main(await s.phone(path));
      assert.doesNotMatch(body, /fills the form|cover letter and fills|letter and fills/, `${look} ${path}`);
      assert.match(body, /Applying is done on your Mac\./, `${look} ${path}`);
      assert.match(main(await s.mac(path)), /fills the form/, `${look} ${path}`);
    }
  }
});

test('round 2, 4: a signed out run of another AI is never called Claude, on the Mac or a phone', async (t) => {
  for (const [ai, error, words] of [['codex', CODEX_OUT, 'Codex is not signed in'], ['copilot', COPILOT.SIGNED_OUT, 'Copilot needs you to sign in'], ['ollama', 'Ollama could not sign in.', 'Ollama could not sign in.']]) {
    const id = '20261209-100000-0a1b2c3d';
    const s = await world(t, 'empty', (dataDir) => ({ runs: fakeRuns(dataDir, [{ id, kind: 'research', ai, status: 'failed', error, params: { target: 'Made-up Co' } }]) }));
    for (const body of [main(await s.mac(`/career/runs/${id}`)), main(await s.phone(`/career/runs/${id}`))]) {
      assert.ok(body.includes(words), `${ai}: ${words}`);
      assert.doesNotMatch(body, /Claude is not signed in|Sign in to Claude/, ai);
    }
  }
});

test('round 2, 5: the links above Your pasted jobs are tall enough to tap on a phone', () => {
  const css = readFileSync(new URL('../static/phone-app.css', import.meta.url), 'utf8');
  assert.match(css, /\.pp-crumb a \{[^}]*min-height: var\(--hit\)/);
});

// Seen in Safari on a simulated iPhone: the date field of Add a reminder lay over the field beside it.
test('a date field keeps to its own half of the line on a phone', () => {
  const css = readFileSync(new URL('../static/phone-app.css', import.meta.url), 'utf8');
  assert.match(css, /input\[type="date"\][^{]*\{[^}]*-webkit-appearance: none;[^}]*max-width: 100%/);
  assert.match(css, /\.rem-add label[^{]*\{[^}]*min-width: 0/);
});

test('round 2, 6: the Codex and voice refusals say your Mac on a phone', () => {
  for (const words of [CANNOT_LOCK, NOT_FOUND, CANNOT]) {
    const page = (status) => problemPage(status, words, '/letters').body.__html;
    assert.match(page(409), HERE, words);
    assert.match(onPhone(() => page(409)), /your Mac/, words);
    assert.doesNotMatch(onPhone(() => page(409)), HERE, words);
  }
});

test('round 2, 7: Draft form answers is not offered on a phone', async (t) => {
  for (const look of ['classic', 'route']) {
    const s = await both(t, { look });
    for (const path of ['/career', '/career/one-click', '/career/applications/1']) {
      assert.doesNotMatch(await s.phone(path), /href="\/career\/apply-helper/, `${look} ${path}`);
      assert.match(await s.mac(path), /href="\/career\/apply-helper/, `${look} ${path}`);
    }
    assert.match(await s.phone('/career/one-click'), /Draft form answers: do this on your Mac/);
  }
});

test('task 12: the check page says where answers are edited, with no link on a phone', async (t) => {
  const s = await world(t, 'oneclick');
  const jobs = createOneClickStore({ stateDir: join(s.temp.dataDir, 'ui-state') }).list().filter((j) => j.ask === 'check');
  assert.ok(jobs.length);
  for (const job of jobs) {
    const [phone, mac] = [main(await s.phone(`/career/one-click/${job.id}`)), main(await s.mac(`/career/one-click/${job.id}`))];
    assert.match(phone, /<p>Edit the answers on your Mac\.<\/p>/);
    const card = /<section class="card check-card">.*?<\/section>/s.exec(phone)[0];
    assert.doesNotMatch(card, /do this on your Mac|then come back to this page|href="\/career\/apply-helper/i);
    assert.match(mac, /href="\/career\/apply-helper[^"]*">[^<]+<\/a> to edit the answers, then come back to this page\./); // the new look renames the link
  }
});
