// Write kinds for setup: save the CV, the profile fields, the personalization sections, a remembered fact, the follow-up settings and the house rules.
// params: { input: { inputId, file }, dryRun? }. The input file sits in the state folder (a run folder); the UI pipes it to the script,
// so no path from a request reaches the script. Each kind returns { key, args, stdinFile } or { error }.
import { stdinKind } from './common.mjs';

export const KINDS = {
  cvSave: stdinKind('cv-save'),
  profileSet: stdinKind('profile-set'),
  personalizationSet: stdinKind('personalization-set'),
  memoryAdd: stdinKind('memory-add'),
  cadenceSet: stdinKind('cadence-set'),
  rulesSet: stdinKind('rules-set'),
};
