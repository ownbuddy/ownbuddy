// The "leave this page?" warning of the two recorders: it stays until the recording is sent or thrown away on purpose.
// The scripts are run on a made-up page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const script = (name) => readFileSync(new URL(`../static/${name}`, import.meta.url), 'utf8');
const tick = () => new Promise((ok) => setImmediate(ok));

function el(extra = {}) {
  const on = {};
  return {
    dataset: {}, classList: { add() {}, remove() {} }, parentElement: { append() {} }, value: '', textContent: '', disabled: false, checked: false,
    addEventListener: (type, fn) => { (on[type] ??= []).push(fn); },
    fire: (type, event = {}) => Promise.all((on[type] ?? []).map((fn) => fn({ preventDefault() {}, ...event }))),
    dispatchEvent() {}, focus() {}, hasAttribute: () => false, querySelectorAll: () => [], ...extra,
  };
}

function browser(more) {
  const leaving = new Set();
  class Recorder {
    static isTypeSupported() { return true; }
    constructor() { this.on = {}; }
    addEventListener(type, fn) { this.on[type] = fn; }
    start() {}
    stop() { this.on.stop(); }
  }
  return {
    leaving,
    context: {
      window: { MediaRecorder: Recorder, DataTransfer: class {}, addEventListener: (t, fn) => leaving.add(fn), removeEventListener: (t, fn) => leaving.delete(fn) },
      MediaRecorder: Recorder,
      navigator: { userAgent: 'Safari', mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } },
      DataTransfer: class { constructor() { this.items = { add() {} }; this.files = []; } },
      File: class {}, Blob: class {}, Event: class {},
      setInterval: () => 1, clearInterval() {}, setTimeout: (fn) => fn(),
      ...more,
    },
  };
}

async function notes({ valid }) {
  const parts = {};
  const $ = (name) => (parts[name] ??= el());
  const panel = el({ querySelector: (s) => $(/"([\w-]+)"/.exec(s)[1]) });
  const file = el();
  const field = el();
  const form = el({ querySelector: (s) => (s === 'input[type="file"]' ? file : field), reportValidity: () => valid });
  form.requestSubmit = () => form.fire('submit', { defaultPrevented: false });
  const b = browser({ document: { getElementById: (id) => (id === 'record-panel' ? panel : form) } });
  const asked = [];
  const answer = { ok: true };
  b.context.window.confirm = (words) => { asked.push(words); return answer.ok; };
  let microphone = 0;
  const media = b.context.navigator.mediaDevices;
  const listen = media.getUserMedia;
  media.getUserMedia = () => { microphone += 1; return listen(); };
  runInNewContext(script('notes-record.js'), b.context);
  await $('start').fire('click');
  assert.equal(b.leaving.size, 1, 'warns while recording');
  await $('stop').fire('click');
  return { ...b, form, file, start: $('start'), stop: $('stop'), asked, answer, microphone: () => microphone };
}

test('Notes: a recording that could not be sent keeps the warning until the form is sent', async () => {
  const n = await notes({ valid: false });
  assert.equal(n.leaving.size, 1);
  await n.form.fire('submit', { defaultPrevented: true });
  assert.equal(n.leaving.size, 1, 'a stopped send sends nothing');
  await n.form.fire('submit', { defaultPrevented: false });
  assert.equal(n.leaving.size, 0);
});

test('Notes: choosing another file throws the recording away, so no warning', async () => {
  const n = await notes({ valid: false });
  await n.file.fire('change');
  assert.equal(n.leaving.size, 0);
});

test('Notes: a recording that is sent at once does not ask', async () => {
  assert.equal((await notes({ valid: true })).leaving.size, 0);
});

const REPLACE = 'The last recording is not saved yet. Record again and replace it?';

test('Notes: Record with an unsent recording in the form asks first; Cancel changes nothing', async () => {
  const n = await notes({ valid: false });
  assert.deepEqual(n.asked, [], 'no question for the first one');
  const kept = n.file.files;
  n.answer.ok = false;
  await n.start.fire('click');
  assert.deepEqual(n.asked, [REPLACE]);
  assert.equal(n.microphone(), 1, 'no new recording');
  assert.equal(n.file.files, kept);
  assert.equal(n.leaving.size, 1);
});

test('Notes: OK records again and replaces it', async () => {
  const n = await notes({ valid: false });
  const first = n.file.files;
  await n.start.fire('click');
  await n.stop.fire('click');
  assert.equal(n.microphone(), 2);
  assert.notEqual(n.file.files, first);
  assert.equal(n.leaving.size, 1);
});

test('Notes: no question after a file the person chose, or after sending', async () => {
  const chosen = await notes({ valid: false });
  await chosen.file.fire('change');
  await chosen.start.fire('click');
  assert.deepEqual(chosen.asked, []);
  assert.equal(chosen.microphone(), 2);
  const sent = await notes({ valid: true });
  await sent.start.fire('click');
  assert.deepEqual(sent.asked, []);
});

async function speak({ reply, state, auto = false, dropped = false }) {
  const field = el({ form: null });
  const form = el({ querySelector: () => null, reportValidity: () => true });
  field.form = form;
  const parts = {};
  const box = el({ querySelector: (s) => (parts[s] ??= el()) });
  box.dataset.speak = 'ask';
  const act = (n) => box.querySelector(`[data-speak-act="${n}"]`);
  act('auto').checked = auto;
  let release;
  const held = new Promise((ok) => { release = ok; });
  const b = browser({
    document: { querySelectorAll: () => [box], getElementById: () => field },
    FormData: class { append() {} },
    fetch: async (url) => ({ ok: true, json: async () => { if (url === '/speak/record') { await held; return reply; } return state; } }),
  });
  b.context.window.fetch = b.context.fetch;
  b.context.window.FormData = b.context.FormData;
  let askedOnSubmit;
  form.requestSubmit = () => { askedOnSubmit = b.leaving.size; };
  runInNewContext(script('speak.js'), b.context);
  await act('start').fire('click');
  await act(dropped ? 'cancel' : 'stop').fire('click');
  const sending = b.leaving.size;
  release();
  for (let i = 0; i < 20; i += 1) await tick();
  return { sending, after: b.leaving.size, askedOnSubmit, status: parts['[data-speak-part="status"]'].className };
}

test('Speak: the warning stays while the sound is on its way, then goes', async () => {
  for (const state of [{ state: 'done', text: 'made up' }, { state: 'empty' }]) {
    const { status, ...warned } = await speak({ reply: { id: '1' }, state });
    assert.deepEqual(warned, { sending: 1, after: 0, askedOnSubmit: undefined });
    assert.match(status, /^speak-status safe is-(ok|bad)$/);
  }
});

test('Speak: "Send when I stop" sends the form without asking', async () => {
  const { status, ...warned } = await speak({ reply: { id: '1' }, state: { state: 'done', text: 'made up' }, auto: true });
  assert.deepEqual(warned, { sending: 1, after: 0, askedOnSubmit: 0 });
});

test('Speak: Cancel throws the recording away, so no warning', async () => {
  assert.equal((await speak({ reply: {}, state: {}, dropped: true })).sending, 0);
});
