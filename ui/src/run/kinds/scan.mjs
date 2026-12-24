// Write kinds for finding jobs: add found roles to the Inbox, and create, change or delete a scheduled scan.
// params: { input: { inputId, file }, dryRun? }. The input file sits in the state folder; the UI pipes it to the script,
// so no path from a request reaches the script. Each kind returns { key, args, stdinFile } or { error }.
import { stdinKind } from './common.mjs';

export const KINDS = {
  inboxAdd: stdinKind('inbox-add'),
  scheduledCreate: stdinKind('scheduled-create'),
  scheduledUpdate: stdinKind('scheduled-update'),
  scheduledDelete: stdinKind('scheduled-delete'),
};
