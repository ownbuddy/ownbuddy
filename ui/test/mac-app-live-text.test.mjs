// Live text in Notes: off in the Mac app, unchanged in a browser. notes-record.js is run on a made-up page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const SCRIPT = readFileSync(new URL('../static/notes-record.js', import.meta.url), 'utf8');
const SAFARI = 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const APP = 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) OwnbuddyApp/1 (abcdef12)';

function page(userAgent, speech) {
  const said = [];
  const live = { disabled: false, parentElement: { append: (text) => said.push(text) }, addEventListener() {} };
  const other = { addEventListener() {} };
  const note = { textContent: 'It is off unless you tick it.' };
  const panel = { hidden: true, querySelector: (s) => (s.includes('="live"') ? live : s.includes('="live-note"') ? note : other) };
  const form = { querySelector: () => other, addEventListener() {} };
  runInNewContext(SCRIPT, {
    document: { getElementById: (id) => (id === 'record-panel' ? panel : form) },
    navigator: { userAgent, mediaDevices: {} },
    window: { MediaRecorder: class {}, DataTransfer: class {}, webkitSpeechRecognition: speech },
  });
  return { shown: !panel.hidden, off: live.disabled, said, note: note.textContent };
}

test('in the Mac app live text is off and says why, though the web view can do it', () => {
  assert.deepEqual(page(APP, class {}), { shown: true, off: true, said: [' (only in the browser)'], note: 'The real transcript is made later on this computer.' });
});

test('in a browser live text is as before', () => {
  assert.deepEqual(page(SAFARI, class {}), { shown: true, off: false, said: [], note: 'It is off unless you tick it.' });
  assert.deepEqual(page(SAFARI, undefined), { shown: true, off: true, said: [' (this browser has none)'], note: 'It is off unless you tick it.' });
});
