// Test preload for ui/tools/care-backup.mjs: waits before the first file is copied, until SIGTERM or SIGUSR2.
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';

const open = fsp.open;
let held = false;
fsp.open = async (path, flags, ...rest) => {
  if (!held && flags === 'wx' && String(path).includes('/files/')) {
    held = true;
    await new Promise((go) => {
      const alive = setInterval(() => {}, 1000);
      const on = () => { clearInterval(alive); go(); };
      process.once('SIGTERM', on);
      process.once('SIGUSR2', on);
      process.stdout.write('{"held":true}\n');
    });
  }
  return open(path, flags, ...rest);
};
syncBuiltinESMExports();
