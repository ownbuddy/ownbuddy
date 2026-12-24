// Adapted from the job-search web dashboard.
// ui-write cadence-set [--in <file>] [--dry-run]: follow-up settings in config/profile.yml from a JSON object
// { enabled?, applied_first_days?, applied_subsequent_days?, applied_max_followups?, responded_initial_days?,
//   responded_subsequent_days?, interview_thankyou_days? }.
import { readJsonInput, saveProfilePatch } from '../ui-setup-common.mjs';

export const CADENCE_KEYS = ['applied_first_days', 'applied_subsequent_days', 'applied_max_followups', 'responded_initial_days', 'responded_subsequent_days', 'interview_thankyou_days'];

export async function run(ctx) {
  const input = readJsonInput(ctx);
  if (input.error) return { ok: false, error: input.error };
  const body = input.value;
  const cadence = {};
  for (const key of CADENCE_KEYS) {
    if (body[key] == null) continue;
    const n = Number.parseInt(String(body[key]), 10);
    if (!Number.isInteger(n) || n < 0 || n > 3650) return { ok: false, error: `${key} must be a whole number of 0 or more` };
    cadence[key] = n;
  }
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') return { ok: false, error: 'enabled must be true or false' };
  const patch = {};
  if (Object.keys(cadence).length) patch.followup_cadence = cadence;
  if (body.enabled !== undefined) patch.follow_ups = { enabled: body.enabled };
  if (Object.keys(patch).length === 0) return { ok: false, error: 'There is nothing to write' };
  return saveProfilePatch(patch, ctx.dryRun);
}
