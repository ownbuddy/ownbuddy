// Voice without Homebrew: what the pages say where voice cannot work and before the first download, and that the script
// stops with its own exit codes. Made-up machines and fake programs only; nothing is installed or downloaded.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { voiceState, voiceMachine, CANNOT, FIRST_TIME } from '../src/data/voice.mjs';
import { speakControls } from '../src/pages/speak.mjs';
import { recordingForm } from '../src/pages/notes-forms.mjs';
import { runKind as speak } from '../src/run/run-kinds/speak-transcribe.mjs';
import { runKind as notes } from '../src/run/run-kinds/notes-transcribe.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'transcribe.sh');
const temp = () => mkdtempSync(join(tmpdir(), 'lo-voice-'));
const put = (path, text = '') => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); chmodSync(path, 0o755); };
const machine = (over = {}) => ({ platform: 'darwin', apple: true, home: temp(), venv: join(temp(), 'venv'), pythons: [], ...over });
const python = (version) => { const p = join(temp(), 'Versions', version, 'bin', 'python3'); put(p); return p; };
afterEach(() => { voiceMachine.current = null; });

test('voice needs an Apple chip and the tool from before or a new enough python3', () => {
  assert.equal(voiceState(machine()).works, false, 'no python3');
  assert.equal(voiceState(machine({ pythons: [python('3.8')] })).works, false, 'too old');
  assert.equal(voiceState(machine({ pythons: [python('3.9')] })).works, true);
  assert.equal(voiceState(machine({ pythons: [python('3.9')], apple: false })).works, false);
  assert.equal(voiceState(machine({ pythons: [python('3.9')], platform: 'linux' })).works, false);
  const m = machine();
  put(join(m.venv, 'bin', 'python'));
  assert.deepEqual(voiceState(m), { works: true, downloaded: false });
  put(join(m.home, '.cache', 'huggingface', 'hub', 'models--mlx-community--whisper-large-v3-mlx', 'snapshots', 'abc', 'weights.npz'));
  assert.deepEqual(voiceState(m), { works: true, downloaded: true });
});

test('where voice cannot work, the pages say so in plain words and give no command', () => {
  voiceMachine.current = machine();
  const box = speakControls('x').__html;
  assert.match(box, /data-speak-off/);
  assert.ok(box.includes(CANNOT));
  const form = recordingForm({ csrf: 't', today: '2026-12-19' }, 'topic').__html;
  assert.ok(form.includes(CANNOT));
  assert.doesNotMatch(form, /type="file"/);
  for (const k of [speak, notes]) {
    assert.equal(k.build({}, {}).error, CANNOT);
    assert.equal(k.failMessage(3), CANNOT);
    assert.doesNotMatch(k.failMessage(4), /brew|pip|ffmpeg|terminal/i);
  }
});

test('before the first download Speak asks; afterwards it does not', () => {
  voiceMachine.current = machine({ pythons: [python('3.9')] });
  assert.match(speakControls('x').__html, /data-speak-first="[^"]*3 GB/);
  assert.match(FIRST_TIME, /3 GB/);
  voiceMachine.current = null;
  assert.doesNotMatch(speakControls('x').__html, /data-speak-first|data-speak-off/);
  const js = readFileSync(join(dirname(SCRIPT), '..', 'ui', 'static', 'speak.js'), 'utf8');
  assert.match(js, /window\.confirm\(words\)/);
});

// The script with a PATH of fake programs only, a temp HOME and a temp tool folder.
function script({ chip = '1', py } = {}) {
  const base = temp();
  const bin = join(base, 'bin');
  const fake = (name, body) => put(join(bin, name), `#!/bin/sh\n${body}\n`);
  fake('uname', 'echo Darwin');
  fake('sysctl', `echo ${chip}`);
  fake('xcode-select', 'exit 2');
  if (py) fake('python3', py);
  symlinkSync('/bin/mkdir', join(bin, 'mkdir'));
  put(join(base, 'rec.wav'), 'x');
  const venv = join(base, 'venv');
  const r = spawnSync('/bin/zsh', ['-f', SCRIPT, join(base, 'rec.wav'), join(base, 'out'), 'auto'], { encoding: 'utf8', env: { PATH: bin, HOME: base, OWNBUDDY_WHISPER_VENV: venv } });
  return { code: r.status, err: r.stderr, made: existsSync(venv) };
}

test('the script stops with its own codes: 3 cannot work, 4 not downloaded', { skip: !existsSync('/bin/zsh') }, () => {
  assert.deepEqual([script({ chip: '0' }).code, script().code, script({ py: 'exit 1' }).code], [3, 3, 3]);
  const failed = script({ py: '[ "$1" = -c ] && exit 0\nexit 1' });
  assert.equal(failed.code, 4, failed.err);
  assert.doesNotMatch(failed.err, /brew/);
});

// A made-up Whisper that hears the given language and answers with the task it was asked to do.
function heard(hears, language) {
  const base = temp();
  const bin = join(base, 'bin');
  for (const [name, body] of [['uname', 'echo Darwin'], ['sysctl', 'echo 1']]) put(join(bin, name), `#!/bin/sh\n${body}\n`);
  symlinkSync('/bin/mkdir', join(bin, 'mkdir'));
  put(join(base, 'lib', 'mlx_whisper.py'), `def transcribe(sound, task, language, **more):
    return {"language": language or "${hears}", "segments": [{"start": 0, "compression_ratio": 1, "avg_logprob": 0, "temperature": 0, "text": f"{task} {language}"}]}\n`);
  put(join(base, 'lib', 'av.py'), 'raise ImportError("not here")\n');
  put(join(base, 'venv', 'bin', 'python'), `#!/bin/sh\nPYTHONPATH="${join(base, 'lib')}" exec /usr/bin/env -u PATH /usr/bin/python3 "$@"\n`);
  put(join(base, 'venv', 'bin', 'pip'), '#!/bin/sh\nexit 0\n');
  put(join(base, 'rec.wav'), 'x');
  const r = spawnSync('/bin/zsh', ['-f', SCRIPT, join(base, 'rec.wav'), join(base, 'out'), language], { encoding: 'utf8', env: { PATH: bin, HOME: base, OWNBUDDY_WHISPER_VENV: join(base, 'venv') } });
  assert.equal(r.status, 0, r.stderr);
  return readFileSync(join(base, 'out', 'rec.english.txt'), 'utf8').trim();
}

test('a message that names a time keeps German as spoken; everything else becomes English as before', { skip: process.platform !== 'darwin' || !existsSync('/bin/zsh') }, () => {
  assert.equal(heard('de', 'timed'), '[00:00] transcribe de');
  assert.equal(heard('en', 'timed'), '[00:00] translate None');
  assert.equal(heard('ta', 'timed'), '[00:00] translate None');
  assert.equal(heard('de', 'auto'), '[00:00] translate None');
  assert.equal(heard('ta', 'ta'), '[00:00] translate ta');
  assert.equal(heard('en', 'en'), '[00:00] transcribe en');
});
