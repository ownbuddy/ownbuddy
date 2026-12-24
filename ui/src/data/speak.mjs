// Short voice messages from the Speak button. The sound is saved in {DATA}/ui-state/speak/, turned into text on this
// Mac by the speak-transcribe run (Whisper, nothing uploaded), read once and then removed with its text file.
// Files older than one hour are removed whenever a new message comes in.
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

export const SPEAK_EXT = /\.(webm|m4a|mp4|ogg|wav)$/i;
export const SPEAK_BASE = /^speak-[0-9a-f]{12}$/;
export const MAX_SPEAK = 25 * 1024 * 1024; // about 20 minutes of speech; a spoken message is far shorter
const HOUR = 3600 * 1000;

export const speakDir = (dataDir) => join(dataDir, 'ui-state', 'speak');
const inside = (dataDir, p) => typeof p === 'string' && resolve(p).startsWith(resolve(speakDir(dataDir)) + sep);

function sweep(dir) {
  for (const n of readdirSync(dir)) {
    try { if (Date.now() - statSync(join(dir, n)).mtimeMs > HOUR) rmSync(join(dir, n), { force: true }); } catch { /* gone */ }
  }
}

// Removes sound and text older than one hour (also at server start).
export function sweepSpeak(dataDir) { const dir = speakDir(dataDir); if (existsSync(dir)) sweep(dir); }

// A new write stream for one upload (name from upload-stream.mjs), after removing old files.
export function openSpeak(dataDir, name) {
  const dir = speakDir(dataDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  sweep(dir);
  return createWriteStream(join(dir, name), { flags: 'wx', mode: 0o600 });
}
export function dropSpeak(dataDir, path) { if (inside(dataDir, path)) rmSync(path, { force: true }); }

// Gives the upload its own base name and the sound type it came with. Returns the file name, e.g. speak-0a1b2c3d4e5f.webm.
export function nameSpeak(dataDir, path, ext, base) {
  if (!inside(dataDir, path) || !SPEAK_BASE.test(base)) return null;
  const file = `${base}.${ext.toLowerCase()}`;
  const target = join(speakDir(dataDir), file);
  rmSync(target, { force: true });
  renameSync(path, target); // inside one folder
  return file;
}

// "[00:03] (?) Hello there" lines -> "Hello there". On silence Whisper writes marks like "[ Silence ]", or only
// "you" or "Thank you." for the whole recording: both count as nothing heard.
export function cleanTranscript(text) {
  const t = String(text ?? '').split('\n')
    .map((l) => l.replace(/^\[\d{2}:\d{2}\]\s*(\(\?\)\s*)?/, '').trim())
    .filter((l) => l && !/^[[(]\s*(silence|music|blank_audio|no speech)[^\])]*[\])]$/i.test(l))
    .join(' ').replace(/\s+/g, ' ').trim().slice(0, 4000);
  return /^(you\.?|thank you\.?|thanks for watching!?)$/i.test(t) ? '' : t;
}

// Reads the text of one message once, then removes the sound and the text. Returns the text ('' when nothing was heard) or null when missing.
export function takeTranscript(dataDir, base) {
  if (!SPEAK_BASE.test(String(base))) return null;
  const dir = speakDir(dataDir);
  const txt = join(dir, `${base}.english.txt`);
  if (!existsSync(txt)) return null;
  let text = '';
  try { text = cleanTranscript(readFileSync(txt, 'utf8')); } catch { return null; }
  dropBase(dataDir, base);
  return text;
}

// Removes every file of one message (sound, text).
export function dropBase(dataDir, base) {
  if (!SPEAK_BASE.test(String(base))) return;
  const dir = speakDir(dataDir);
  if (!existsSync(dir)) return;
  for (const n of readdirSync(dir)) if (n.startsWith(`${base}.`)) rmSync(join(dir, n), { force: true });
}
