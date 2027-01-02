// Run kind "notes-transcribe": a recording of a Notes topic becomes an English transcript on this Mac (scripts/notes-recording.sh,
// local Whisper; a video keeps only its sound). No Claude, nothing uploaded. When it is done the summary run starts (notes-summary).
// params: { topic, base, file, lang, date }.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CANNOT, NO_DOWNLOAD, voiceState } from '../../data/voice.mjs';
import { TOPIC, ENTRY } from '../../data/notes.mjs';
import { aiOfRun } from '../../ai-words.mjs';

const FILE = /^(\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]{0,60})\.(mp3|m4a|wav|mp4|mov|webm)$/;
export const LANGS = Object.freeze(['en', 'de', 'fr', 'es', 'tr', 'ar', 'hi', 'ta', 'auto']); // the same as LANGUAGES in actions/notes.mjs

export function checkParams(p = {}) {
  const m = FILE.exec(String(p.file ?? ''));
  if (!TOPIC.test(String(p.topic ?? '')) || !ENTRY.test(String(p.base ?? '')) || !m || m[1] !== p.base || !LANGS.includes(p.lang)) return null;
  return { topic: p.topic, base: p.base, file: p.file, lang: p.lang, date: p.base.slice(0, 10) };
}
export const recordingsOf = (dataDir, topic) => join(dataDir, 'notes', topic, 'recordings');

export const runKind = {
  name: 'notes-transcribe',
  lane: 'audio',
  timeoutMs: 4 * 3600 * 1000, // the first run downloads the Whisper model (about 3 GB); a long call takes a while
  build(params, env) {
    if (!voiceState().works) return { error: CANNOT };
    const p = checkParams(params);
    if (!p) return { error: 'This recording is not known' };
    const dir = recordingsOf(env.dataDir, p.topic);
    const file = [p.file, `${p.base}.m4a`].find((f) => existsSync(join(dir, f))); // a video already turned into its sound
    if (!file) return { error: 'The recording file is missing' };
    return { program: 'shell', key: 'notesRecording', args: [join(dir, file), dir, p.lang], label: 'Notes: turn a recording into text on this computer' };
  },
  failMessage: (code) => (code === 3 ? CANNOT : code === 4 ? NO_DOWNLOAD : ''),
  finalize(output, meta = {}) {
    const p = checkParams(meta.params);
    if (!p || !existsSync(join(recordingsOf(meta.dataDir, p.topic), `${p.base}.english.txt`))) return { error: 'Whisper finished but wrote no transcript.' };
    return { artifacts: {}, proposal: null, message: `The transcript is ready. ${aiOfRun(meta).Name} now writes the summary.`, next: { kind: 'notes-summary', params: p } };
  },
};
