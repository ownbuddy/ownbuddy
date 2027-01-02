// Run kind "speak-transcribe": a short voice message from a Speak button becomes text on this Mac. It runs the same
// local transcriber as the Notes recordings (scripts/notes-recording.sh, Whisper; nothing uploaded) with language "auto", or
// "timed" for a box whose words name a time (scripts/transcribe.sh says why).
// The page reads the text once through GET /speak/status/<run id> (speak-wiring.mjs), which also removes the files.
// params: { base, file, timed? }.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CANNOT, NO_DOWNLOAD, voiceState } from '../../data/voice.mjs';
import { speakDir, SPEAK_BASE } from '../../data/speak.mjs';

const FILE = /^(speak-[0-9a-f]{12})\.(webm|m4a|mp4|ogg|wav)$/;

export function checkSpeak(p = {}) {
  const m = FILE.exec(String(p.file ?? ''));
  return m && SPEAK_BASE.test(String(p.base ?? '')) && m[1] === p.base ? { base: p.base, file: p.file } : null;
}

export const runKind = {
  name: 'speak-transcribe',
  lane: 'audio',
  timeoutMs: 3600 * 1000, // the very first run downloads the Whisper model
  build(params, env) {
    if (!voiceState().works) return { error: CANNOT };
    const p = checkSpeak(params);
    if (!p) return { error: 'This recording is not known' };
    const dir = speakDir(env.dataDir);
    if (!existsSync(join(dir, p.file))) return { error: 'The recording file is missing' };
    return { program: 'shell', key: 'notesRecording', args: [join(dir, p.file), dir, params.timed === true ? 'timed' : 'auto'], label: 'Speak: turn your voice into text on this computer' };
  },
  failMessage: (code) => (code === 3 ? CANNOT : code === 4 ? NO_DOWNLOAD : ''),
  finalize(output, meta = {}) {
    const p = checkSpeak(meta.params);
    if (!p || !existsSync(join(speakDir(meta.dataDir), `${p.base}.english.txt`))) return { error: 'Whisper finished but wrote no text.' };
    return { artifacts: {}, message: 'Your voice is now text.' };
  },
};
