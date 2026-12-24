// Adapted from the job-search web dashboard.
// ui-read personalization --json: which sections of modes/_profile.md are filled, still the template, or missing.
import { join } from 'node:path';
import { getJobSearchRoot } from '../../path-resolver.mjs';
import { sectionState } from '../personalization.mjs';
import { CODE_DIR, readOrNull } from '../ui-setup-common.mjs';

export async function run() {
  const user = readOrNull(join(getJobSearchRoot(), 'modes', '_profile.md'));
  const template = readOrNull(join(CODE_DIR, 'modes', '_profile.template.md'));
  if (!template) return { ok: false, error: 'The profile template is missing' };
  return { ok: true, exists: user !== null, sections: sectionState(user ?? '', template) };
}
