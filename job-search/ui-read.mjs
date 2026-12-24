#!/usr/bin/env node
/**
 * ui-read.mjs — read only commands for the web UI.
 *
 * Usage:
 *   node ui-read.mjs <command> --json
 *
 * Commands: portals, profile, personalization, memory, scheduled, cadence-settings, rules
 *
 * Read only: never writes. Every command prints JSON with --json.
 * Exit codes: 0 done, 1 error or usage.
 */

import { dispatch } from './lib/ui-dispatch.mjs';
import { isMainModule } from './lib/is-main-module.mjs';

export const COMMANDS = ['portals', 'profile', 'personalization', 'memory', 'scheduled', 'cadence-settings', 'rules'];

const USAGE = `Usage:
  node ui-read.mjs <command> --json
Commands: portals, profile, personalization, memory, scheduled, cadence-settings, rules`;

if (isMainModule(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    process.exit(0);
  }
  process.exitCode = await dispatch({ script: 'ui-read.mjs', dir: 'ui-read', commands: COMMANDS, usage: USAGE, takesIn: false }, process.argv.slice(2));
}
