// Imported by helpers.mjs, and by any test that renders without it: whatever the shell has set, a test reads and writes a
// made-up data folder. The variable is pointed at a temporary one, not removed: without it the app falls back to data/.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const GUARD_DATA = mkdtempSync(join(tmpdir(), 'ownbuddy-ui-guard-'));
process.env.OWNBUDDY_DATA_DIR = GUARD_DATA;
delete process.env.JOB_SEARCH_DATA_DIR;
delete process.env.OWNBUDDY_JOBS; // a shell set for a test copy must not change what the tests see
process.env.OWNBUDDY_MAC_APP = '0'; // the Mac app card never looks at this Mac: tests see what Linux sees
process.env.OWNBUDDY_PHONE = '0'; // a server a test starts has no phone access: this Mac's Tailscale is never reached
process.on('exit', () => rmSync(GUARD_DATA, { recursive: true, force: true }));
