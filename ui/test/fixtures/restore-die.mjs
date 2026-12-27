// Loaded into the real server with --import, for restore-flow.test.mjs: the process is killed (kill -9) just after its
// DIE_AT-th rename inside the data folder, which is in the middle of finishing a restore.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const at = Number(process.env.DIE_AT);
const rename = fs.renameSync;
let n = 0;
fs.renameSync = (a, b) => {
  const out = rename(a, b);
  if (process.env.NODE_TEST_CONTEXT && String(b).startsWith(process.env.OWNBUDDY_DATA_DIR) && ++n === at) process.kill(process.pid, 'SIGKILL');
  return out;
};
syncBuiltinESMExports();
