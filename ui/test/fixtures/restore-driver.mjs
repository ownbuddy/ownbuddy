// The server before the restart, for restore-flow.test.mjs: the real app on made-up folders, one backup, one restore and
// a made-up restart. One JSON word a line says how far it is. DIE: the moment it (or its restore program) is killed.
import { writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { join } from 'node:path';
import { createApp } from '../../src/app.mjs';
import { readCare } from '../../../scripts/care/care-state.mjs';
import { readOwner } from '../../../scripts/care/owner.mjs';

const { ROOT: rootDir, DATA: dataDir, DIE = '', AFTER = '' } = process.env;
if (!rootDir || !dataDir) process.exit(0); // picked up by node --test as a file of its own
if (!process.env.NODE_TEST_CONTEXT) process.exit(9);
const say = (word, more = {}) => writeFileSync(1, `${JSON.stringify({ word, ...more })}\n`);
const kill = (pid) => { try { process.kill(pid, 'SIGKILL'); } catch { /* gone already */ } };
const until = async (test) => { for (;;) { const v = test(); if (v) return v; await new Promise((ok) => setImmediate(ok)); } };

const relaunch = async ({ env }) => {
  say('relaunch', { id: env.OWNBUDDY_RESTORE });
  if (DIE === 'relaunch') kill(process.pid);
  if (AFTER === 'no-restart') throw new Error('made up');
  process.exit(0);
};
const app = createApp({ rootDir, dataDir, relaunch, fetchRates: async () => '', look: 'classic' });
const server = createServer(app);
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const visit = (path) => new Promise((ok, no) => request({ host: '127.0.0.1', port: server.address().port, path, headers: { Host: 'localhost' } }, (res) => { res.resume(); res.on('end', ok); }).on('error', no).end());
await visit('/'); // the app begins on its first visit

const { care } = app;
const started = care.start('hand');
if (!started.ok) { say('no-backup', started); process.exit(1); }
const good = await until(() => readCare(dataDir).lastResult);
writeFileSync(join(dataDir, 'notes', 'note.md'), 'today');
writeFileSync(join(dataDir, 'notes', 'new.md'), 'made after the backup');
say('backed', { name: good.name });
if (DIE === 'before') kill(process.pid);
// The backup's program saves its result a moment before its run has ended.
let r = await care.restore(good.name, { inside: false });
while (!r.ok && ['task', 'backup'].includes(r.code)) { await new Promise((ok) => setImmediate(ok)); r = await care.restore(good.name, { inside: false }); }
say('restoring', r.ok ? { run: r.run.id } : r);
if (!r.ok) process.exit(1);
if (DIE === 'server') kill(process.pid);
if (DIE === 'stop') say('stopped', care.stopRestore());
if (DIE === 'child' || DIE === 'both') {
  const child = await until(() => readOwner(dataDir).child);
  kill(child);
  if (DIE === 'both') kill(process.pid);
}
// Ends by the made-up restart, or here once the restore is over.
await until(() => { const s = care.restoreState(); return !s.running && s.last; });
say('over', { last: care.restoreState().last });
server.close();
app.close();
process.exit(0);
