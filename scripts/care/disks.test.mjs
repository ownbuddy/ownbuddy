import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MARK, parsePlist, macDisk, linuxDisks, listDisks, findDisk, chooseDisk, lookAtDisk, markOf } from './disks.mjs';
import { placeOf, resolvePlace, diskOf } from './place.mjs';
import { world, fakeFs, fault, tree } from './helpers.mjs';

const plist = (o) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${Object.entries(o).map(([k, v]) => `\t<key>${k}</key>\n\t${typeof v === 'boolean' ? `<${v}/>` : typeof v === 'number' ? `<integer>${v}</integer>` : `<string>${String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</string>`}`).join('\n')}
</dict>
</plist>
`;
const info = (mount, more = {}) => ({ BusProtocol: 'USB', FilesystemType: 'exfat', Internal: false, MountPoint: mount, VolumeName: 'Made', TotalSize: 500, WritableVolume: true, ...more });

// A made-up /Volumes: each entry is a folder that answers as another disk than the folder itself.
function mac(t, disks) {
  const w = world(t);
  const volumes = join(w.base, 'Volumes');
  mkdirSync(volumes);
  const infos = {};
  const add = (entry, more = {}) => { mkdirSync(join(volumes, entry), { recursive: true }); infos[join(volumes, entry)] = info(join(volumes, entry), { VolumeName: entry.replace(/ \d$/, ''), ...more }); return join(volumes, entry); };
  for (const [entry, more] of Object.entries(disks)) add(entry, more);
  const fs = fakeFs({
    lstat: async (real, p, o) => {
      const st = await real(p, o);
      if (infos[p] || Object.keys(infos).some((m) => p.startsWith(`${m}/`))) { const n = 1 + Object.keys(infos).findIndex((m) => p === m || p.startsWith(`${m}/`)); st.dev += o?.bigint ? BigInt(n) : n; }
      return st;
    },
    statfs: async () => ({ blocks: 1000, bsize: 10, bavail: 400 }),
  });
  const exec = async (program, args) => { assert.deepEqual([program, ...args.slice(0, 2)], ['/usr/sbin/diskutil', 'info', '-plist']); if (!infos[args[2]]) throw new Error('unknown'); return plist(infos[args[2]]); };
  return { ...w, volumes, infos, add, opts: { platform: 'darwin', volumes, fs, exec } };
}

test('the property list of diskutil is read', () => {
  assert.deepEqual(parsePlist(plist({ A: 'x & <y>', B: 5, C: true, D: false })), { A: 'x & <y>', B: 5, C: true, D: false });
  assert.deepEqual(parsePlist('<plist version="1.0"><dict><key>L</key><array><string/><dict/><array/><data>AA==</data></array></dict></plist>'), { L: ['', {}, [], 'AA=='] });
  assert.equal(Object.getPrototypeOf(parsePlist('<plist><dict><key>__proto__</key><dict/></dict></plist>')), Object.prototype);
  for (const bad of ['', 'Could not find disk', '<plist><dict><key>a</key>', '<plist><dict><string>x</string></dict></plist>']) assert.throws(() => parsePlist(bad), /property list/);
});

test('Mac: the start disk, inner disks, images and network folders are left out', () => {
  assert.deepEqual(macDisk(info('/Volumes/A')), { mount: '/Volumes/A', name: 'Made', fs: 'exfat', writable: true, size: 500, uuid: '', locked: false });
  assert.ok(macDisk(info('/Volumes/card', { Internal: true, RemovableMedia: true })));
  assert.equal(macDisk(info('/Volumes/A', { WritableVolume: false })).writable, false);
  for (const more of [{ MountPoint: '/' }, { MountPoint: '' }, { Internal: true }, { Internal: undefined }, { BusProtocol: 'Disk Image' }, { FilesystemType: 'smbfs' }, { FilesystemType: 'nfs' }]) {
    assert.equal(macDisk(info('/Volumes/A', more)), null, JSON.stringify(more));
  }
  assert.ok(macDisk(info('/Volumes/A', { BusProtocol: 'Disk Image' }), { images: true }));
});

test('Linux: what is mounted for this person, without the start disk, images and network folders', () => {
  const line = (mount, fs, source, options = 'rw,nosuid') => `36 25 8:17 / ${mount} ${options} shared:1 - ${fs} ${source} ${options.split(',')[0]}`;
  const text = [
    line('/', 'ext4', '/dev/sda2'),
    line('/media/sam/My\\040Disk', 'vfat', '/dev/sdb1'),
    line(`/run/media/sam/${Buffer.from('Büro').toString('latin1')}`, 'exfat', '/dev/sdc1', 'ro,nosuid'),
    line('/media/sam/again', 'ext4', '/dev/sda2'),
    line('/media/sam/image', 'ext4', '/dev/loop3'),
    line('/media/sam/share', 'cifs', '//made/share'),
    line('/media/sam/nfs', 'nfs4', 'made:/x'),
    line('/media/sam/a/inside', 'ext4', '/dev/sdd1'),
    line('/media/other/theirs', 'ext4', '/dev/sde1'),
    line('/home', 'ext4', '/dev/sda3'),
    'broken line',
  ].join('\n');
  assert.deepEqual(linuxDisks(text, { user: 'sam' }), [
    { source: '/dev/sdb1', mount: '/media/sam/My Disk', name: 'My Disk', fs: 'vfat', writable: true, uuid: '', locked: false },
    { source: '/dev/sdc1', mount: '/run/media/sam/Büro', name: 'Büro', fs: 'exfat', writable: false, uuid: '', locked: false },
  ]);
  assert.ok(linuxDisks(text, { user: 'sam', images: true }).some((d) => d.name === 'image'));
});

test('a test never reads this computer, and Linux is listed from the mount table', async (t) => {
  assert.deepEqual(await listDisks(), []);
  assert.deepEqual(await listDisks({ platform: 'linux' }), []);
  assert.deepEqual(await listDisks({ platform: 'win32', mountinfo: () => '' }), []);
  const { base } = world(t);
  const fs = fakeFs({ readdir: async () => [], statfs: async () => ({ blocks: 8, bsize: 2, bavail: 4 }) });
  const got = await listDisks({ platform: 'linux', user: 'sam', fs, mountinfo: async () => '1 2 8:1 / /media/sam/D rw - ext4 /dev/sdb1 rw' });
  assert.deepEqual(got, [{ mount: '/media/sam/D', name: 'D', fs: 'ext4', writable: true, uuid: '', locked: false, size: 16, free: 8, refused: false, id: null, label: 'D' }]);
  assert.deepEqual(await listDisks({ platform: 'linux', mountinfo: async () => { throw fault('EIO'); }, fs: { ...fs, base } }), []);
});

test('the list: only other disks, two of one name told apart, a refused one says so', async (t) => {
  const m = mac(t, { Twin: {}, 'Twin 1': {}, Shut: {}, Share: { FilesystemType: 'smbfs' } });
  symlinkSync('/', join(m.volumes, 'Macintosh HD'));
  mkdirSync(join(m.volumes, 'left over')); // a folder where a disk was: same disk as /Volumes
  const fs = { ...m.opts.fs, readdir: async (p) => { if (p === join(m.volumes, 'Shut')) throw fault('EPERM'); return readdirSync(p); } };
  const got = await listDisks({ ...m.opts, fs });
  assert.deepEqual(got.map((d) => [d.label, d.name, d.refused]), [['Shut', 'Shut', true], ['Twin', 'Twin', false], ['Twin (2)', 'Twin', false]]);
  assert.equal(got[1].free, 4000);
  assert.equal(got[1].size, 10000);
});

test('choosing a disk makes its folder and id, and it is found by the id, not the name', async (t) => {
  const m = mac(t, { Photos: {}, 'Photos 1': {} });
  const second = join(m.volumes, 'Photos 1');
  const chosen = await chooseDisk(second, m.opts);
  assert.equal(chosen.ok, true);
  assert.deepEqual([Object.keys(chosen.place), chosen.place.mount], [['id', 'name', 'mount'], second]);
  assert.match(chosen.place.id, /^[0-9a-f]{16}$/);
  assert.deepEqual((await chooseDisk(second, m.opts)).place, chosen.place, 'the same id the next time');
  assert.equal(existsSync(join(m.volumes, 'Photos', 'Ownbuddy Backups')), false);
  const found = await findDisk(chosen.place, m.opts);
  assert.equal(found.place, join(second, 'Ownbuddy Backups'));
  const settings = { backup: { place: chosen.place } };
  assert.equal(placeOf({ home: m.base, env: {}, settings }), null);
  const { found: _look, ...there } = await resolvePlace({ home: m.base, env: {}, settings, ...m.opts });
  assert.deepEqual(there, { ok: true, place: found.place, disk: { id: chosen.place.id, name: chosen.place.name, writable: true } });

  const no = async () => (await findDisk(chosen.place, m.opts)).code;
  mkdirSync(join(m.volumes, 'Photos', 'Ownbuddy Backups'));
  writeFileSync(join(m.volumes, 'Photos', 'Ownbuddy Backups', MARK), readFileSync(join(second, 'Ownbuddy Backups', MARK)));
  assert.equal(await no(), 'disk-two');
  rmSync(join(second, 'Ownbuddy Backups'), { recursive: true });
  rmSync(join(m.volumes, 'Photos', 'Ownbuddy Backups'), { recursive: true });
  assert.equal(await no(), 'disk-other', 'one of that name, but not the chosen one');
  delete m.infos[second];
  delete m.infos[join(m.volumes, 'Photos')];
  assert.equal(await no(), 'disk-away');
  assert.deepEqual(await resolvePlace({ home: m.base, env: {}, settings, ...m.opts }), { ok: false, code: 'disk-away', disk: chosen.place });
});

test('a setting that is not understood names no disk, and nothing else is used instead', async (t) => {
  const { base } = world(t);
  for (const place of ['/made/up', { id: 'short' }, { name: 'x' }, 7]) {
    assert.equal(diskOf({ backup: { place } }), null);
    assert.deepEqual(await resolvePlace({ home: base, env: {}, settings: { backup: { place } } }), { ok: false, code: 'disk', disk: null });
  }
  assert.deepEqual(await resolvePlace({ home: base, env: {}, settings: {} }), { ok: true, place: join(base, 'Ownbuddy Backups'), disk: null });
});

test('choosing fails with its own code and writes nothing elsewhere', async (t) => {
  const m = mac(t, { Ro: { WritableVolume: false }, File: {}, Link: {}, Full: {}, Old: {} });
  writeFileSync(join(m.volumes, 'File', 'Ownbuddy Backups'), 'x');
  symlinkSync(m.data, join(m.volumes, 'Link', 'Ownbuddy Backups'));
  const at = (name, opts = m.opts) => chooseDisk(join(m.volumes, name), opts).then((r) => r.code);
  const before = tree(m.data);
  assert.equal(await at('Ro'), 'disk-readonly');
  assert.equal(await at('File'), 'file');
  assert.equal(await at('Link'), 'link');
  assert.equal(await at('gone'), 'disk-away');
  for (const [code, want] of [['ENOSPC', 'full'], ['EROFS', 'disk-readonly'], ['EPERM', 'disk-refused'], ['EACCES', 'write']]) {
    assert.equal(await at('Full', { ...m.opts, fs: { ...m.opts.fs, mkdir: async () => { throw fault(code); } } }), want);
  }
  assert.deepEqual(tree(m.data), before);
  mkdirSync(join(m.volumes, 'Old', 'Ownbuddy Backups'));
  symlinkSync(join(m.data, 'reminders.md'), join(m.volumes, 'Old', 'Ownbuddy Backups', MARK)); // never written through
  assert.equal((await chooseDisk(join(m.volumes, 'Old'), m.opts)).ok, true);
  assert.deepEqual(tree(m.data), before);
});

test('the disk is looked at again: gone, a leftover folder, another id, refused', async (t) => {
  const m = mac(t, { D: {} });
  const disk = join(m.volumes, 'D');
  const { place } = await chooseDisk(disk, m.opts);
  const at = join(disk, 'Ownbuddy Backups');
  const look = (fs = m.opts.fs) => lookAtDisk(at, place.id, { fs });
  assert.equal((await look()).ok, true);
  assert.deepEqual(await lookAtDisk(at, 'f'.repeat(16), { fs: m.opts.fs }), { ok: false, code: 'disk-away' });
  assert.deepEqual(await look(fakeFs({})), { ok: false, code: 'disk-away' }, 'the same folder on the start disk');
  assert.deepEqual(await look({ ...m.opts.fs, lstat: async () => { throw fault('EPERM'); } }), { ok: false, code: 'disk-refused' });
  unlinkSync(join(at, MARK));
  assert.deepEqual(await look(), { ok: false, code: 'disk-away' });
  assert.equal(await markOf(join(m.base, 'none')), null);
});

test('a name with an accent: the folder list and diskutil write the letter in two ways', async (t) => {
  const m = mac(t, {});
  const listed = m.add('Secu\u0308'); // two code points, as a Mac lists it
  m.infos[listed] = info(join(m.volumes, 'Sec\u00fc'), { VolumeName: 'Sec\u00fc' });
  const got = await listDisks(m.opts);
  assert.deepEqual(got.map((d) => d.mount), [listed], 'offered, with the path as it is listed');
  const chosen = await chooseDisk(listed, m.opts);
  assert.equal((await findDisk(chosen.place, m.opts)).ok, true);
});

test('a copy of the id on another disk is not the chosen disk', async (t) => {
  const m = mac(t, { Mine: { VolumeUUID: 'AAAA' } });
  const mine = join(m.volumes, 'Mine');
  const { place } = await chooseDisk(mine, m.opts);
  assert.equal(place.uuid, 'AAAA');
  assert.deepEqual(diskOf({ backup: { place } }), place);
  const settings = { backup: { place } };
  m.infos[mine].VolumeUUID = 'BBBB'; // the same folder and id file on another disk
  assert.deepEqual(await findDisk(place, m.opts), { ok: false, code: 'disk-changed' });
  assert.deepEqual(await resolvePlace({ home: m.base, env: {}, settings, ...m.opts }), { ok: false, code: 'disk-changed', disk: place });
  delete m.infos[mine].VolumeUUID;
  assert.equal((await findDisk(place, m.opts)).code, 'disk-changed', 'it had one when it was chosen');
  assert.equal((await findDisk({ id: place.id, name: place.name }, m.opts)).ok, true, 'chosen without one: the id alone');
  m.infos[mine].VolumeUUID = 'BBBB';
  assert.equal((await chooseDisk(mine, m.opts)).place.uuid, 'BBBB', 'choosing it again takes it');
  // The copy and the chosen disk together: the uuid tells them apart.
  const other = m.add('Copy', { VolumeUUID: 'CCCC' });
  mkdirSync(join(other, 'Ownbuddy Backups'));
  writeFileSync(join(other, 'Ownbuddy Backups', MARK), readFileSync(join(mine, 'Ownbuddy Backups', MARK)));
  assert.equal((await findDisk({ ...place, uuid: 'BBBB' }, m.opts)).disk.mount, mine);
});

test('Linux takes the uuid from the names the system keeps', async () => {
  const fs = fakeFs({
    realpath: async (_real, p) => (p === '/dev/disk/by-uuid/1234-ABCD' ? '/dev/sdb1' : p === '/dev/disk/by-uuid/other' ? '/dev/sda1' : p),
    readdir: async (_real, p) => (p === '/dev/disk/by-uuid' ? ['other', '1234-ABCD'] : []),
    statfs: async () => ({ blocks: 1, bsize: 1, bavail: 1 }),
  });
  const got = await listDisks({ platform: 'linux', user: 'sam', fs, mountinfo: async () => '1 2 8:1 / /media/sam/D rw - vfat /dev/sdb1 rw' });
  assert.deepEqual([got[0].uuid, got[0].source], ['1234-ABCD', undefined]);
  assert.equal(macDisk(info('/Volumes/A', { FileVault: true })).locked, true);
});

test('Linux: a renamed disk is found by its uuid, without reading another disk, all from made-up files', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'ob-linux-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const ID = 'c'.repeat(16);
  const UUID = '1111-2222';
  for (const disk of ['Holiday pictures', 'Other']) mkdirSync(join(base, disk, 'Ownbuddy Backups'), { recursive: true });
  writeFileSync(join(base, 'Holiday pictures', 'Ownbuddy Backups', MARK), JSON.stringify({ app: 'ownbuddy', disk: ID }));
  const touched = [];
  const real = (p) => (p.startsWith('/media/sam/') ? (touched.push(p), join(base, p.slice('/media/sam/'.length))) : p);
  const names = { '/dev/disk/by-uuid/9999-0000': '/dev/sdc1', [`/dev/disk/by-uuid/${UUID}`]: '/dev/sdb1' };
  const fs = {
    ...Object.fromEntries(['lstat', 'statfs', 'open', 'readFile'].map((n) => [n, (p, ...rest) => nodeFs[n](real(p), ...rest)])),
    readdir: (p, ...rest) => (p === '/dev/disk/by-uuid' ? Promise.resolve(['9999-0000', UUID]) : nodeFs.readdir(real(p), ...rest)),
    realpath: async (p) => names[p] ?? p,
  };
  const table = '1 0 8:1 / / rw - ext4 /dev/sda1 rw\n2 1 8:17 / /media/sam/Holiday\\040pictures rw - ext4 /dev/sdb1 rw\n3 1 8:33 / /media/sam/Other rw - ext4 /dev/sdc1 rw';
  const opts = { platform: 'linux', user: 'sam', fs, mountinfo: async () => table };
  const want = { id: ID, name: 'Sample', mount: '/media/sam/Sample', uuid: UUID };
  const found = await findDisk(want, opts);
  assert.deepEqual([found.ok, found.place], [true, '/media/sam/Holiday pictures/Ownbuddy Backups']);
  assert.deepEqual(touched.filter((p) => p.startsWith('/media/sam/Other')), []);
  assert.equal((await findDisk({ ...want, uuid: '' }, opts)).code, 'disk-away', 'by name alone it is not there');
});

test('a block-for-block copy (same uuid, same mark) is never silently taken for the disk', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'ob-twin-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const ID = 'd'.repeat(16);
  for (const disk of ['Sample', 'Sample 1', 'Other']) {
    mkdirSync(join(base, disk, 'Ownbuddy Backups'), { recursive: true });
    writeFileSync(join(base, disk, 'Ownbuddy Backups', MARK), JSON.stringify({ app: 'ownbuddy', disk: ID }));
  }
  const asked = [];
  const lstat = async (p, o) => { const st = await nodeFs.lstat(p, o); if (p !== base && p.startsWith(base)) st.dev += 1; return st; };
  const exec = async (_p, args) => {
    const at = args[2] === 'AAAA-1111' ? join(base, 'Sample') : args[2]; // by uuid the computer names one of the two
    asked.push(at);
    return `<plist><dict><key>MountPoint</key><string>${at}</string><key>VolumeName</key><string>${at.endsWith('Other') ? 'Other' : 'Sample'}</string><key>VolumeUUID</key><string>AAAA-1111</string><key>Internal</key><false/><key>FilesystemType</key><string>exfat</string><key>WritableVolume</key><true/></dict></plist>`;
  };
  const opts = { platform: 'darwin', volumes: base, fs: { ...nodeFs, lstat }, exec };
  const want = { id: ID, name: 'Sample', mount: join(base, 'Sample'), uuid: 'AAAA-1111' };
  assert.deepEqual(await findDisk(want, opts), { ok: false, code: 'disk-two' });
  assert.ok(!asked.includes(join(base, 'Other')), 'a disk of another name is not read');
});
