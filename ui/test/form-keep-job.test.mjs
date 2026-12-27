// A pasted job is not lost when the person is sent away to add a CV, a profile or target roles. form-keep.js keeps it
// in this browser tab and puts it back into the box on /career. The script is run on a made-up page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const SCRIPT = readFileSync(new URL('../static/form-keep.js', import.meta.url), 'utf8');
const PASTE = '/career/do/paste-jobs';
const SCORE = '/career/do/ai-evaluate';
const JOB = 'Backend Developer at Quillbrook GmbH, Berlin';

const field = (name, type = 'textarea', value = '') => ({ name, type, value });
function form(action, fields, { confirm = false } = {}) {
  const fold = { tagName: 'DETAILS', open: false, parentElement: null };
  const elements = [field('csrf', 'hidden', 'x'), ...fields];
  return {
    method: 'post', elements, fold, parentElement: fold, style: {}, scrollIntoView() {},
    getAttribute: () => action, closest: () => (confirm ? {} : null),
    querySelector: (s) => (s === 'input[name="cancel"]' ? elements.find((e) => e.name === 'cancel') ?? null : null),
  };
}
const pasteBox = (value) => form(PASTE, [field('text', 'textarea', value)]);
const matchBox = (url, posting) => form(SCORE, [field('url', 'url', url), field('posting', 'textarea', posting)]);
const button = (action) => form(action, [field('url', 'hidden', 'https://jobs.example.test/1')]);

// One browser tab: its sessionStorage stays while pages come and go.
function tab() {
  const store = new Map();
  return {
    store,
    open(path, { forms = [], keep = false, confirm = false, problem = false, back = false } = {}) {
      const on = {};
      const btn = { hidden: true, addEventListener() {} };
      const listen = (type, fn) => { on[type] = fn; };
      runInNewContext(SCRIPT, {
        sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
        document: {
          forms, addEventListener: listen,
          querySelector: (s) => ((s === '[data-go-back]' && problem) || (s === '.confirm-buttons' && confirm) || (s === '[data-keep-job]' && keep) ? btn : null),
        },
        window: { addEventListener: listen, setTimeout: (fn) => fn() },
        location: { pathname: path }, history: { scrollRestoration: 'auto', back() {} },
        performance: { getEntriesByType: () => [{ type: back ? 'back_forward' : 'navigate' }] },
      });
      on.pageshow({ persisted: false });
      return { submit: (f) => on.submit({ target: f }), type: (f, el, value) => { el.value = value; el.form = f; on.input({ target: el }); } };
    },
  };
}
const career = (t, forms) => { t.open('/career', { forms }); return forms; };

test('a pasted job is kept across the CV import and the role steps and filled in on /career', () => {
  const t = tab();
  const box = pasteBox(JOB);
  t.open('/career', { forms: [box] }).submit(box);
  const importer = form('/career/do/run-start', [field('text', 'textarea', 'my CV')]);
  t.open('/career/cv', { forms: [importer], keep: true }).submit(importer);
  t.open('/career/runs/20261228-101010-abcdef12'); // reading a CV is a run as well
  const roles = form('/career/do/profile-save', [field('roles', 'text', 'Backend Developer')]);
  t.open('/getting-ready', { forms: [roles], keep: true }).submit(roles);
  t.open('/getting-ready', { confirm: true });
  t.open('/career/settings');
  const [next] = career(t, [pasteBox('')]);
  assert.equal(next.elements[1].value, JOB);
  assert.equal(next.fold.open, true);
  assert.equal(career(t, [pasteBox('')])[0].elements[1].value, JOB, 'still there on the next visit');
});

test('the match box gets its link and words back, and buttons with a hidden link are left alone', () => {
  const t = tab();
  const box = matchBox('https://jobs.example.test/9', JOB);
  t.open('/career', { forms: [box] }).submit(box);
  t.open('/getting-ready', { keep: true });
  const card = button(SCORE);
  const [, match, paste] = career(t, [card, matchBox('', ''), pasteBox('')]);
  assert.deepEqual([match.elements[1].value, match.elements[2].value], ['https://jobs.example.test/9', JOB]);
  assert.equal(card.elements[1].value, 'https://jobs.example.test/1');
  assert.equal(card.fold.open, false);
  assert.equal(paste.elements[1].value, '', 'only the box it came from');
});

test('something new in the box is never overwritten', () => {
  const t = tab();
  const box = matchBox('', JOB);
  t.open('/career', { forms: [box] }).submit(box);
  t.open('/career/cv', { keep: true });
  const [match] = career(t, [matchBox('https://jobs.example.test/new', '')]);
  assert.deepEqual([match.elements[1].value, match.elements[2].value], ['https://jobs.example.test/new', '']);
});

test('the next start forgets the text, and a start that is sent away again keeps it again', () => {
  const t = tab();
  const box = pasteBox(JOB);
  t.open('/career', { forms: [box] }).submit(box);
  t.open('/getting-ready', { keep: true });
  const [again] = career(t, [pasteBox('')]);
  t.open('/career', { forms: [again] }).submit(again);
  t.open('/getting-ready', { keep: true });
  assert.equal(career(t, [pasteBox('')])[0].elements[1].value, JOB, 'kept again');
  const other = pasteBox('another job');
  t.open('/career', { forms: [other] }).submit(other);
  t.open('/career/confirm/abc', { confirm: true });
  assert.equal(career(t, [pasteBox('')])[0].elements[1].value, '');
});

test('a button that is sent away keeps the text pasted before; one that starts forgets it', () => {
  const t = tab();
  const box = pasteBox(JOB);
  t.open('/career', { forms: [box] }).submit(box);
  t.open('/getting-ready', { keep: true });
  const start = button('/career/do/one-click-start');
  t.open('/career/inbox', { forms: [start] }).submit(start);
  t.open('/getting-ready', { keep: true });
  assert.equal(career(t, [pasteBox('')])[0].elements[1].value, JOB);
  t.open('/career/inbox', { forms: [start] }).submit(start);
  t.open('/career/confirm/abc', { confirm: true });
  assert.equal(career(t, [pasteBox('')])[0].elements[1].value, '');
});

test('a page without the mark keeps nothing, and another form is not a job', () => {
  const t = tab();
  const box = pasteBox(JOB);
  t.open('/career', { forms: [box] }).submit(box);
  t.open('/career/applications');
  assert.equal(career(t, [pasteBox('')])[0].elements[1].value, '');
  const note = form('/career/do/cv-save', [field('text', 'textarea', 'my CV')]);
  t.open('/career/cv', { forms: [note] }).submit(note);
  t.open('/getting-ready', { keep: true });
  assert.equal(career(t, [pasteBox('')])[0].elements[1].value, '');
  assert.equal(t.store.size, 0);
});

test('Cancel and "Please check this" fill the form as before', () => {
  const t = tab();
  const box = pasteBox(JOB);
  t.open('/career', { forms: [box] }).submit(box);
  const cancel = form('/career/confirm/abc', [field('cancel', 'hidden', '1')], { confirm: true });
  t.open('/career/confirm/abc', { forms: [cancel], confirm: true }).submit(cancel);
  assert.equal(career(t, [pasteBox('')])[0].elements[1].value, JOB);
  assert.equal(t.store.size, 0);
  t.open('/career', { forms: [box] }).submit(box);
  t.open('/career/do/paste-jobs', { problem: true });
  const fresh = pasteBox('');
  t.open('/career', { forms: [fresh], back: true });
  assert.equal(fresh.elements[1].value, JOB);
  assert.equal(t.store.size, 0);
});

test('a kept job the person deletes from the box does not come back', () => {
  const t = tab();
  const box = pasteBox(JOB);
  t.open('/career', { forms: [box] }).submit(box);
  t.open('/career/cv', { keep: true });
  const again = pasteBox('');
  const page = t.open('/career', { forms: [again] });
  const el = again.elements[1];
  assert.equal(el.value, JOB);
  page.type(again, el, `${JOB} and more`);
  assert.ok(t.store.has('lo-job'), 'typing on keeps it');
  page.type(again, el, '');
  const [later] = career(t, [pasteBox('')]);
  assert.equal(later.elements[1].value, '');
});

test('Cancel after a button for another job keeps the job pasted before', () => {
  const t = tab();
  const box = pasteBox(JOB);
  t.open('/career', { forms: [box] }).submit(box);
  t.open('/getting-ready', { keep: true });
  const start = button('/career/do/one-click-start');
  t.open('/career/inbox', { forms: [start] }).submit(start);
  const cancel = form('/career/confirm/abc', [field('cancel', 'hidden', '1')], { confirm: true });
  t.open('/career/confirm/abc', { forms: [cancel], confirm: true }).submit(cancel);
  t.open('/career/inbox', { forms: [button('/career/do/one-click-start')] });
  assert.equal(career(t, [pasteBox('')])[0].elements[1].value, JOB);
});

test('Cancel or Back after sending the kept job itself keeps it for later too', () => {
  for (const how of ['cancel', 'back']) {
    const t = tab();
    const box = pasteBox(JOB);
    t.open('/career', { forms: [box] }).submit(box);
    t.open('/getting-ready', { keep: true });
    const [again] = career(t, [pasteBox('')]);
    t.open('/career', { forms: [again] }).submit(again);
    const cancel = form('/career/confirm/abc', [field('cancel', 'hidden', '1')], { confirm: true });
    const page = t.open('/career/confirm/abc', { forms: [cancel], confirm: true });
    if (how === 'cancel') page.submit(cancel);
    const back = pasteBox('');
    t.open('/career', { forms: [back], back: how === 'back' });
    assert.equal(back.elements[1].value, JOB, how);
    t.open('/career/cv');
    assert.equal(career(t, [pasteBox('')])[0].elements[1].value, JOB, `${how}, after another page`);
  }
});
