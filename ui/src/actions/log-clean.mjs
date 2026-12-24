// Keeps free text the founder typed (notes) out of the action log. The set-status script echoes the note
// and replacedNote in its JSON answer; here they become noteLength and replacedNoteLength. Any other place
// the note text shows up (an error line, say) is replaced too, for notes of 3 characters or more.
const KEYS = ['note', 'replacedNote', 'contact']; // contact: the follow-up log script echoes it; kept as contactLength
const MIN_REDACT = 3;

// Parses JSON object text, or returns null.
function parse(text) {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch { return null; }
}

// Notes found in the plan steps and in the scripts' JSON answers.
export function collectNotes(steps, results) {
  const found = new Set();
  for (const s of steps || []) {
    for (const k of ['note', 'contact']) if (typeof s?.params?.[k] === 'string') found.add(s.params[k]);
  }
  for (const r of results || []) {
    const v = parse(r.stdout || '');
    if (v) for (const k of KEYS) if (typeof v[k] === 'string') found.add(v[k]);
  }
  return [...found].filter((n) => n.length >= MIN_REDACT).sort((a, b) => b.length - a.length);
}

// Text with the note words replaced by their length.
export function redact(text, notes) {
  let out = String(text ?? '');
  for (const n of notes) out = out.split(n).join(`(note, ${n.length} characters)`);
  return out;
}

// One script answer (stdout or stderr) made safe for the log. When the plan carried a note, a line that is
// not JSON is not kept at all (it could repeat the note, even a short one); the exit code and summary remain.
export function cleanAnswer(text, notes, hasNote = false) {
  const v = parse(String(text ?? '').trim());
  if (!v) return hasNote ? '' : redact(text, notes);
  const out = {};
  for (const [k, val] of Object.entries(v)) {
    if (KEYS.includes(k) && typeof val === 'string') out[`${k}Length`] = val.length;
    else out[k] = val;
  }
  return redact(JSON.stringify(out, null, 2), notes);
}
