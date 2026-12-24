#!/usr/bin/env node
/**
 * ui-write.mjs — write commands for the web UI (one file per command in lib/ui-write/).
 *
 * Usage:
 *   node ui-write.mjs <command> [--in <file>] [--dry-run] --json
 *
 * Commands: save-evaluation, save-cv-pdf, save-cover-pdf, cv-save, profile-set, personalization-set, memory-add, cadence-set, inbox-add, scheduled-create, scheduled-update, scheduled-delete, portals-filters, portals-set-url, portals-add, portals-start, rules-set, design-set
 *
 * --in must be a file inside $OWNBUDDY_DATA_DIR/ui-state/, else exit 1. Each write takes a lock, keeps a .bak and writes atomically. --dry-run writes nothing.
 * Exit codes: 0 done, 1 error or usage.
 */

import { dispatch } from './lib/ui-dispatch.mjs';
import { isMainModule } from './lib/is-main-module.mjs';

export const COMMANDS = ['save-evaluation', 'save-cv-pdf', 'save-cover-pdf', 'cv-save', 'profile-set', 'personalization-set', 'memory-add', 'cadence-set', 'inbox-add', 'scheduled-create', 'scheduled-update', 'scheduled-delete', 'portals-filters', 'portals-set-url', 'portals-add', 'portals-start', 'rules-set', 'design-set'];

const USAGE = `Usage:
  node ui-write.mjs <command> [--in <file>] [--dry-run] --json
Commands: save-evaluation, save-cv-pdf, save-cover-pdf, cv-save, profile-set, personalization-set, memory-add, cadence-set, inbox-add, scheduled-create, scheduled-update, scheduled-delete, portals-filters, portals-set-url, portals-add, portals-start, rules-set, design-set`;

if (isMainModule(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    process.exit(0);
  }
  process.exitCode = await dispatch({ script: 'ui-write.mjs', dir: 'ui-write', commands: COMMANDS, usage: USAGE, takesIn: true }, process.argv.slice(2));
}
