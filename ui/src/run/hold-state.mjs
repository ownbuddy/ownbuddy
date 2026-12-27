// What it means that a backup is being put back: {DATA}/.restore/hold stands. The jobs that run by themselves read the
// same file (own-job.mjs in the career module). Kept on its own so that every writer can ask without loading anything else.
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const HELD = 'Your files are being put back. Wait for that to finish.';
export const held = (dataDir) => existsSync(join(dataDir, '.restore', 'hold'));

// In this process: true refuses every change. 'drain' is the short time in which requests already under way still finish.
let holding = false;
export function holdWrites(on) { holding = on; }
export const holdsAll = () => holding === true;
// True when a change to this data may not start. The file is asked too, so a second server on another port waits as well.
export const writesHeld = (dataDir) => holding === true || (holding !== 'drain' && !!dataDir && held(dataDir));
