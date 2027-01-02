// Entry point. Listens on 127.0.0.1 only. PORT defaults to 3100.
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './src/app.mjs';
import { parsePort, defaultPaths } from './src/config.mjs';
import { startUpdateChecks } from './src/update-wiring.mjs';
import { openApp } from './src/restore-start.mjs';
import { shippedPhone } from './src/phone/shipped.mjs';

const raw = process.env.PORT;
const port = parsePort(raw);
if (port === null) {
  console.error(`ownbuddy ui: PORT must be a number from 1 to 65535 (got "${raw}").`);
  process.exit(1);
}

// The app is made only after the port is ours: making it marks left over runs as interrupted, and a second copy started by
// mistake must not do that to the runs of the copy that is already open.
let app = null;
const server = createServer((req, res) => app(req, res));
// After an update the new copy starts while the old one is still closing: it waits up to 15 seconds for the port.
let retries = process.env.OWNBUDDY_RESTARTED === '1' || process.env.LIFE_OPS_RESTARTED === '1' ? 50 : 0; // the second comes from the version before the new name
const doorRetries = retries; // the phone door waits for its port as long
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && retries-- > 0) { setTimeout(() => server.listen(port, '127.0.0.1'), 300); return; }
  console.error(err.code === 'EADDRINUSE'
    ? `ownbuddy ui: port ${port} is already in use. Try PORT=<another number>.`
    : `ownbuddy ui: could not start (${err.code || err.message}).`);
  process.exit(1);
});
// The restore the server before this one restarted for. Read once: a later restart must not carry it on.
const asked = process.env.OWNBUDDY_RESTORE ?? '';
delete process.env.OWNBUDDY_RESTORE;
server.listen(port, '127.0.0.1', () => {
  const paths = defaultPaths();
  const make = () => {
    const made = createApp({ ...paths, usageRoot: join(homedir(), '.claude', 'projects'), phone: shippedPhone() });
    if (process.env.OWNBUDDY_UPDATE_CHECK !== '0') startUpdateChecks({ rootDir: paths.rootDir, dataDir: paths.dataDir });
    // The phone door opens only now, after a restore that was under way is finished. Off (as it is at first): nothing is run.
    made.phones?.start({ retries: doorRetries }).catch(() => console.error('ownbuddy ui: the phone door did not open'));
    return made;
  };
  const start = openApp({ dataDir: paths.dataDir, make, asked }); // a restore under way is finished first
  app = start.handler;
  start.open();
  console.log(`ownbuddy ui: http://localhost:${port}/ (Ctrl+C to stop)`);
});
