// Adapted from the job-search web dashboard.
// ui-read memory --json: the remembered facts (the bullets in the notes block of modes/_profile.md).
import { join } from 'node:path';
import { getJobSearchRoot } from '../../path-resolver.mjs';
import { readOrNull } from '../ui-setup-common.mjs';
import { NOTES_START, NOTES_END } from '../ui-write-notes.mjs';

export async function run() {
  const md = readOrNull(join(getJobSearchRoot(), 'modes', '_profile.md')) ?? '';
  const i = md.indexOf(NOTES_START);
  const j = md.indexOf(NOTES_END);
  const block = i !== -1 && j > i ? md.slice(i + NOTES_START.length, j) : '';
  const facts = block.split('\n').map((l) => /^\s*-\s+(.*\S)\s*$/.exec(l)?.[1]).filter(Boolean);
  return { ok: true, facts };
}
