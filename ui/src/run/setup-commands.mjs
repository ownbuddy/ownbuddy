// The set-up programs the app may run after a confirm page. Fixed commands only: nothing in them comes from a request.
// planSetupRun(b, { jobSearchDir, dataDir, setup? }) -> { program, argv, cwd, env } or { error }.
// setup = { bash?, platform? } is for tests only: a made-up installer and a made-up system name.
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { buildEnv } from './exec.mjs';
import { realOrNull } from './run-support.mjs';
import { INSTALL_COMMAND } from '../data/getting-ready.mjs';

export const NO_PACKAGES = 'The job search packages are not installed yet. Close Ownbuddy, then double-click Start Ownbuddy again.';

export function planSetupRun(b, { jobSearchDir, dataDir, setup = {} }) {
  const platform = setup.platform ?? process.platform;
  const env = buildEnv(dataDir);
  if (b.key === 'schedule' || b.key === 'schedule-remove') {
    if (platform !== 'darwin' && platform !== 'linux') return { error: 'The schedule is not available on this computer.' };
    const script = join(jobSearchDir, 'scripts', 'install-scan-schedule.sh');
    return { program: '/bin/sh', argv: b.key === 'schedule' ? [script] : [script, 'remove'], cwd: jobSearchDir, env };
  }
  if (b.key === 'browser') {
    const cli = join(jobSearchDir, 'node_modules', 'playwright', 'cli.js');
    if (!existsSync(cli)) return { error: NO_PACKAGES };
    return { program: process.execPath, argv: [cli, 'install', 'chromium'], cwd: jobSearchDir, env };
  }
  if (b.key === 'claude') {
    if (platform !== 'darwin') return { error: 'This button works on a Mac only.' };
    const bash = setup.bash ?? '/bin/bash';
    if (process.env.NODE_TEST_CONTEXT) { // while tests run, the real installer can never start
      const tmp = realOrNull(tmpdir());
      const real = setup.bash ? realOrNull(bash) : null;
      if (!tmp || !real || !(real + sep).startsWith(tmp + sep)) return { error: 'Refusing to run the installer while tests run' };
    }
    return { program: bash, argv: ['-c', `set -o pipefail; ${INSTALL_COMMAND}`], cwd: tmpdir(), env };
  }
  return { error: 'That set-up step is not known.' };
}
