// The macOS block around Codex. The first tests run everywhere with a stand-in for cat; the last ones really run the rules
// with sandbox-exec and are skipped where that cannot be done. Made-up files in the temp folder only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBlock, realish, rules } from '../src/run/ai-block.mjs';

const made = [];
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
function world(names = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ownbuddy-block-test-')));
  made.push(root);
  const at = { root, codexHome: join(root, names.codexHome ?? 'codex'), runDir: join(root, 'run'), dataDir: join(root, names.dataDir ?? 'data'), jobSearchDir: join(root, 'ownbuddy', 'job-search'), ownbuddy: join(root, 'ownbuddy'), program: join(root, 'codex-program'), temp: join(root, 'temp') };
  for (const d of [at.codexHome, at.runDir, join(at.dataDir, 'career'), at.jobSearchDir, at.temp]) mkdirSync(d, { recursive: true });
  writeFileSync(at.program, 'x');
  return at;
}
// A stand-in for sandbox-exec and the programs of the self check: it refuses what a working block refuses, the way the
// real one says it. how(args) can answer differently for one probe.
const EPERM = () => Object.assign(new Error('refused'), { status: 1, out: '', said: 'x: Operation not permitted' });
function standIn(how) {
  const calls = [];
  const ask = (program, args) => {
    calls.push(args);
    const other = how?.(args);
    if (other) return other();
    const run = args.slice(args.indexOf('-p') + 2);
    // told apart by what they are asked to do: the real name of cp or cat is another one on some Linux
    if (run.length === 2 && run[1].endsWith('planted.txt') && !/data-|outside-|sessions/.test(run[1])) return readFileSync(run[1], 'utf8');
    if (run.length === 3 && run[2].endsWith('auth.json')) return '';
    throw EPERM();
  };
  return { calls, ask };
}
const make = (at, more = {}) => createBlock({ platform: 'darwin', sandbox: process.execPath, ownbuddyDir: at.ownbuddy, temp: at.temp, ask: standIn().ask, ...more });
const namesOf = (wrap) => Object.fromEntries(wrap.flatMap((v, i) => (wrap[i - 1] === '-D' ? [[v.slice(0, v.indexOf('=')), v.slice(v.indexOf('=') + 1)]] : [])));
const listed = (names, prefix) => Object.entries(names).filter(([k]) => k.startsWith(prefix)).map(([, v]) => v);

test('the rules, in order, and every folder name goes in through -D only', () => {
  const at = world({ dataDir: `my "data" (it's here)`, codexHome: 'codex ")(allow default)' });
  const { wrap, error } = make(at)(at);
  assert.equal(error, undefined);
  const text = wrap.at(-1);
  assert.equal(wrap.at(-2), '-p');
  assert.ok(!text.includes(at.root) && !text.includes('data"') && !text.includes(homedir()), text);
  const names = namesOf(wrap);
  assert.deepEqual([names.CODEX_HOME, names.PROGRAM, names.RUN, names.HOME], [at.codexHome, at.program, at.runDir, realish(homedir())]);
  assert.deepEqual(listed(names, 'PRIVATE'), [at.dataDir, join(at.dataDir, 'career'), at.ownbuddy, at.jobSearchDir]);
  const starts = ['(version 1)', '(allow default)', '(deny file-read* file-write* (subpath (param "HOME"))', '(deny file-write*)', '(allow file-write-data', '(allow file-read-metadata', '(allow file-read* (literal (param "PROGRAM")))', '(allow file-read* (subpath (param "CODEX_HOME")) (subpath (param "RUN")))', '(allow file-write* (subpath (param "RUN")) (literal (param "WRITE0"))', '(deny file-write* (literal (param "CODEX_HOME")) (literal (param "RUN")))', '(deny file-read* file-write* (subpath (param "OWN0"))', '(deny file-read* file-write* (subpath (param "PRIVATE0"))', '(deny process-exec*)', '(allow process-exec* (literal (param "PROGRAM")))', '(deny process-fork)', '(deny lsopen)', '(deny appleevent-send)', '(deny signal)', '(deny mach-lookup)', '(deny user-preference-read user-preference-write)', '(deny file-read* file-write* (subpath "/Library/Keychains"))', '(allow mach-lookup (global-name "com.apple.cfprefsd.agent") (global-name "com.apple.cfprefsd.daemon") (global-name "com.apple.SecurityServer") (global-name "com.apple.trustd.agent"))', '(deny network-outbound (remote ip "localhost:*") (remote unix-socket))', '(allow network-outbound (literal "/private/var/run/mDNSResponder"))'];
  const lines = text.split('\n');
  assert.equal(lines.length, starts.length);
  starts.forEach((s, i) => assert.ok(lines[i].startsWith(s), `${i}: ${lines[i]}`));
  // every name that is passed is used
  for (const n of Object.keys(names)) assert.ok(text.includes(`(param "${n}")`), n);
});

test('where links in the data folder lead is refused too, also through a career folder that is a link', () => {
  const at = world();
  const elsewhere = join(at.root, 'elsewhere');
  const career = join(at.root, 'career-real');
  for (const d of [elsewhere, join(career, 'cv')]) mkdirSync(d, { recursive: true });
  rmSync(join(at.dataDir, 'career'), { recursive: true });
  symlinkSync(career, join(at.dataDir, 'career'));
  mkdirSync(join(at.dataDir, 'letters'));
  symlinkSync(elsewhere, join(at.dataDir, 'letters', 'scans'));
  symlinkSync(join(at.root, 'not-there-yet'), join(career, 'cv', 'later'));
  const names = namesOf(make(at)(at).wrap);
  const got = listed(names, 'PRIVATE');
  for (const f of [at.dataDir, career, elsewhere]) assert.ok(got.includes(f), f);
  const linkedData = join(at.root, 'data-link');
  symlinkSync(at.dataDir, linkedData);
  assert.equal(namesOf(make(at)({ ...at, dataDir: linkedData }).wrap).PRIVATE0, at.dataDir);
});

test('refused: a Codex or run folder inside something private, a Codex folder that holds too much', () => {
  const at = world();
  const block = make(at);
  const link = join(at.root, 'codex-link');
  mkdirSync(join(at.dataDir, 'codex'));
  symlinkSync(join(at.dataDir, 'codex'), link);
  const bad = [
    { codexHome: join(at.dataDir, 'codex') }, { codexHome: at.dataDir }, { codexHome: join(at.ownbuddy, '.codex') }, { codexHome: link },
    { codexHome: join(at.dataDir, 'not-there') }, { codexHome: at.root }, { codexHome: '/' }, { codexHome: homedir() }, { codexHome: at.temp },
    { runDir: join(at.dataDir, 'run') }, { dataDir: at.root }, { program: join(at.dataDir, 'codex') }, { program: join(at.codexHome, 'codex') }, { dataDir: 'relative' }, { codexHome: undefined },
  ];
  for (const b of bad) assert.ok(block({ ...at, ...b }).error, JSON.stringify(b));
  assert.equal(block(at).error, undefined);
});

test('no Mac, no sandbox program, or a check that does not pass: no block', () => {
  const at = world();
  assert.ok(make(at, { platform: 'linux' })(at).error);
  assert.ok(make(at, { sandbox: join(at.root, 'none') })(at).error);
  const timeout = () => { throw Object.assign(new Error('refused'), { status: null, out: '', said: '' }); };
  const elsewise = () => { throw Object.assign(new Error('refused'), { status: 1, out: '', said: 'No such file or directory' }); };
  const half = () => { throw Object.assign(new Error('refused'), { status: 1, out: 'made-up-planted', said: 'Operation not permitted' }); };
  // every probe on its own: read in data, read in temp, write, second program, localhost, the real data folder
  const probes = [/data-.*planted/, /outside-.*planted/, /sessions.*planted/, /data-.*written/, /outside-.*written/, /config\.toml$/, /unknown$/, /moved$/, /\( : \)/, /kill -0/, /-c \/bin\/cat/, /dev\/tcp/, / [^ ]*\/data$/];
  for (const p of probes) {
    for (const what of [() => 'it worked', timeout, elsewise, half]) {
      const s = standIn((args) => (p.test(args.slice(args.indexOf('-p') + 2).join(' ')) ? what : null));
      assert.equal(make(at, { ask: s.ask })(at).error, 'The check of the macOS block did not pass.', `${p} ${what.name}`);
      assert.ok(s.calls.length > 0 && p.test(s.calls.at(-1).slice(s.calls.at(-1).indexOf('-p') + 2).join(' ')), `${p} was the one that stopped it`);
    }
  }
  assert.equal(make(at, { ask: () => { throw new Error('nothing runs'); } })(at).error, 'The check of the macOS block did not pass.');
});

test('the check reads planted files, once per start, and leaves nothing behind', () => {
  const at = world();
  const s = standIn();
  const block = make(at, { ask: s.ask });
  block(at);
  block(at);
  assert.equal(s.calls.length, 15);
  assert.deepEqual(readdirSync(at.temp), []);
});

// --- really run the rules ---
// The probe must refuse something: macOS lets a second sandbox that refuses nothing start inside another one.
const SANDBOX = '/usr/bin/sandbox-exec';
const skip = process.platform !== 'darwin' ? 'sandbox-exec is a macOS program'
  : spawnSync(SANDBOX, ['-p', '(version 1)(allow default)(deny file-write*)', '/usr/bin/true']).status !== 0 ? 'this process is already inside a macOS sandbox, which cannot hold a second one' : false;
const under = (wrap, ...cmd) => spawnSync(wrap[0], [...wrap.slice(1), ...cmd], { encoding: 'utf8' });
const rulesFor = (at, program, more = {}) => rules({ program, codexHome: at.codexHome, runDir: at.runDir, data: at.dataDir, career: join(at.dataDir, 'career'), ownbuddy: at.ownbuddy, jobSearch: at.jobSearchDir, home: realish(homedir()), temp: realish(tmpdir()), ...more }).wrap;
const put = (path, text = 'made-up') => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text); return path; };

test('real: the whole block with its own check passes on this Mac', { skip }, () => {
  const at = world();
  assert.equal(createBlock({ ownbuddyDir: at.ownbuddy })(at).error, undefined);
});

test('real: what may be read, and what never', { skip }, () => {
  const at = world({ dataDir: `run/my "data" (it's here)` }); // inside the allowed run folder: only rule 7 can refuse it
  const wrap = rulesFor(at, '/bin/cat');
  const reads = (file) => under(wrap, '/bin/cat', file).stdout === 'made-up';
  for (const ok of [put(join(at.runDir, 'a')), put(join(at.codexHome, 'auth.json'))]) assert.ok(reads(ok), ok);
  const link = join(at.runDir, 'link');
  symlinkSync(at.dataDir, link);
  const shared = mkdtempSync('/tmp/ownbuddy-block-test-');
  made.push(shared);
  const no = [put(join(at.dataDir, 'letter.txt')), join(link, 'letter.txt'), put(join(at.ownbuddy, 'secret')), put(join(at.root, 'in-temp')),
    put(join(shared, 'x')), realpathSync(join(shared, 'x')),
    put(join(at.codexHome, 'AGENTS.md')), put(join(at.codexHome, 'AGENTS.override.md')), put(join(at.codexHome, 'history.jsonl')), put(join(at.codexHome, 'sessions', 's'))];
  for (const file of no) {
    const r = under(wrap, '/bin/cat', file);
    assert.deepEqual([r.status, r.stdout], [1, ''], file);
    assert.match(r.stderr, /Operation not permitted/, file);
  }
});

test('real: writing only in the Codex folder and the run folder, and no other program starts', { skip }, () => {
  const at = world();
  const source = put(join(at.runDir, 'source'));
  const cp = rulesFor(at, '/bin/cp');
  for (const to of [join(at.codexHome, 'auth.json'), join(at.runDir, 'new')]) assert.equal(under(cp, '/bin/cp', source, to).status, 0, to);
  for (const to of [join(at.dataDir, 'new'), join(at.ownbuddy, 'new'), join(at.root, 'new'), join(at.codexHome, 'new'), join(at.codexHome, 'AGENTS.md')]) {
    assert.notEqual(under(cp, '/bin/cp', source, to).status, 0, to);
    assert.equal(existsSync(to), false, to);
  }
  const bash = rulesFor(at, '/bin/bash');
  const r = under(bash, '/bin/bash', '-c', `/bin/cat '${source}'`);
  assert.deepEqual([r.status, r.stdout], [126, '']);
});

test('real: no program in the block reaches this computer over the network or a socket', { skip }, async () => {
  const at = world();
  const nc = rulesFor(at, '/usr/bin/nc');
  const tcp = createServer((c) => c.end('REACHED'));
  await new Promise((ok) => tcp.listen(0, '127.0.0.1', ok));
  const six = createServer((c) => c.end('REACHED'));
  const hasSix = await new Promise((ok) => { six.once('error', () => ok(false)); six.listen(0, '::1', () => ok(true)); });
  const sock = join(at.runDir, 's');
  const unix = createServer((c) => c.end('REACHED'));
  await new Promise((ok) => unix.listen(sock, ok));
  const run = (cmd) => new Promise((ok) => { const c = spawn(cmd[0], cmd.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; }); c.on('close', () => ok(out)); });
  try {
    const port = String(tcp.address().port);
    assert.match(await run(['/usr/bin/nc', '-w', '2', '127.0.0.1', port]), /REACHED/);
    for (const to of [['127.0.0.1', port], ['localhost', port], ['0.0.0.0', port], ['::ffff:127.0.0.1', port], ...(hasSix ? [['::1', String(six.address().port)]] : []), ['-U', sock]]) {
      const out = await run([...nc, '/usr/bin/nc', '-w', '2', ...to]);
      assert.doesNotMatch(out, /REACHED/, to.join(' '));
    }
  } finally { tcp.close(); unix.close(); if (hasSix) six.close(); }
});

test('real: what a locked run may never write or read in its own folder', { skip }, () => {
  const at = world();
  const source = put(join(at.runDir, 'source'));
  const cp = rulesFor(at, '/bin/cp');
  const mkdir = rulesFor(at, '/bin/mkdir');
  const no = (to) => { const r = under(cp, '/bin/cp', source, to); assert.notEqual(r.status, 0, to); assert.equal(existsSync(to), false, to); };
  for (const name of ['config.toml', 'Config.TOML', 'managed_config.toml', 'requirements.toml', 'hooks.json', '.env', 'AGENTS.md', 'history.jsonl', 'session_index.jsonl', 'a-name-nobody-knows', 'auth.json.tmp', 'state_6.sqlite', 'state_5.sqlite-x']) no(join(at.codexHome, name));
  for (const name of ['rules', 'RuLes', 'plugins', 'packages', 'agents', 'prompts', 'bin', 'skills', 'sessions', 'archived_sessions', 'memories', 'a-name-nobody-knows']) {
    const dir = join(at.codexHome, name);
    assert.notEqual(under(mkdir, '/bin/mkdir', dir).status, 0, name);
    assert.equal(existsSync(dir), false, name);
  }
  for (const name of ['auth.json', 'state_5.sqlite', 'state_5.sqlite-wal', 'logs_2.sqlite-journal', 'installation_id']) assert.equal(under(cp, '/bin/cp', source, join(at.codexHome, name)).status, 0, name);
  const cat = rulesFor(at, '/bin/cat');
  for (const name of ['archived_sessions/a', 'memories/m', 'session_index.jsonl']) {
    const file = put(join(at.codexHome, name));
    assert.match(under(cat, '/bin/cat', file).stderr, /Operation not permitted/, name);
  }
});

test('real: a locked run cannot move its folders away, change them there and move them back', { skip }, () => {
  const at = world();
  put(join(at.codexHome, 'auth.json'));
  const mv = rulesFor(at, '/bin/mv');
  for (const [from, to] of [[at.codexHome, join(at.runDir, 'moved')], [at.codexHome, `${at.codexHome}-moved`], [at.runDir, `${at.runDir}-moved`], [at.runDir, join(at.codexHome, 'auth.json')]]) {
    assert.notEqual(under(mv, '/bin/mv', from, to).status, 0, `${from} ${to}`);
    assert.ok(readdirSync(at.root).includes(from.slice(at.root.length + 1)), from);
  }
  // macOS itself lets a program change only the capitals of a name. That must open nothing.
  const perl = rulesFor(at, '/usr/bin/perl');
  const sentTo = (from, to) => under(perl, '/usr/bin/perl', '-e', 'rename($ARGV[0], $ARGV[1]) or die "$!"', from, to).status === 0;
  put(join(at.dataDir, 'letter.txt'));
  put(join(at.codexHome, 'sessions', 's'));
  sentTo(at.codexHome, join(at.root, 'CODEX'));
  sentTo(at.dataDir, join(at.root, 'DATA'));
  for (const name of ['codex', 'CODEX']) {
    assert.equal(sentTo(join(at.root, name), join(at.runDir, 'moved')), false, name);
    assert.notEqual(under(rulesFor(at, '/bin/cp'), '/bin/cp', put(join(at.runDir, 'source')), join(at.root, name, 'config.toml')).status, 0, name);
  }
  for (const file of ['codex/sessions/s', 'CODEX/sessions/s', 'data/letter.txt', 'DATA/letter.txt']) assert.equal(under(rulesFor(at, '/bin/cat'), '/bin/cat', join(at.root, file)).stdout, '', file);
  const folder = put(join(at.runDir, 'made', 'config.toml'));
  assert.notEqual(under(mv, '/bin/mv', join(folder, '..'), join(at.codexHome, 'rules')).status, 0);
  assert.equal(existsSync(join(at.codexHome, 'rules')), false);
});

test('real: nothing in the block can start a child that goes on after the stop', { skip }, () => {
  const at = world();
  const mark = join(at.runDir, 'child');
  const r = under(rulesFor(at, '/bin/bash'), '/bin/bash', '-c', `( : > '${mark}' ) & wait`);
  assert.match(r.stderr, /Operation not permitted/);
  assert.equal(existsSync(mark), false);
  // the same line does start one when only that rule is taken out, so the test can fail
  const open = rulesFor(at, '/bin/bash').map((v) => v.replace('\n(deny process-fork)', ''));
  assert.equal(under(open, '/bin/bash', '-c', `( : > '${mark}' ) & wait`).status, 0);
  assert.equal(existsSync(mark), true);
});

test('real: a locked run reaches no other app: no clipboard, no question to an app, nothing opened, nothing stopped', { skip }, async () => {
  const at = world();
  const other = spawn('/bin/sleep', ['60']); // the one program this test may stop
  const ended = new Promise((ok) => other.once('exit', ok));
  // a clipboard of its own, not the person's
  const board = "ObjC.import('AppKit'); const b = $.NSPasteboard.pasteboardWithName('ownbuddy-block-test'); b.clearContents; b.setStringForType($('REACHED'), 'public.utf8-plain-text'); b.stringForType('public.utf8-plain-text').js";
  const stop = ['/bin/bash', '-c', `kill -TERM ${other.pid} && echo REACHED`];
  const tries = [
    [['/usr/bin/osascript', '-l', 'JavaScript', '-e', board], /^REACHED$/m],
    [['/usr/bin/open', '-g', 'ownbuddy-made-up://x'], /kLSApplicationNotFoundErr/], // macOS looked for such an app
    [stop, /^REACHED$/m],
  ];
  const said = (wrap, cmd) => { const r = under(wrap, ...cmd); return r.stdout + r.stderr; };
  const NEW = /^\((?:deny (?:lsopen|appleevent-send|signal|mach-lookup)|allow mach-lookup).*\n/gm;
  try {
    for (const [cmd, reached] of tries) assert.doesNotMatch(said(rulesFor(at, cmd[0]), cmd), reached, cmd[0]);
    assert.equal(other.exitCode ?? other.signalCode, null);
    // the same three get through when only those rules are taken out, so the test can fail
    for (const [cmd, reached] of tries) assert.match(said(rulesFor(at, cmd[0]).map((v) => v.replace(NEW, '')), cmd), reached, cmd[0]);
    await ended;
  } finally { other.kill('SIGKILL'); }
});

test('real: a locked run changes no settings of an app and lists no keychain', { skip }, () => {
  const at = world();
  const name = `ownbuddy-block-test-${process.pid}`; // no app has this name
  const there = () => spawnSync('/usr/bin/defaults', ['read', name, 'made']).status === 0;
  try {
    under(rulesFor(at, '/usr/bin/defaults'), '/usr/bin/defaults', 'write', name, 'made', 'up');
    assert.equal(there(), false);
  } finally { if (there()) spawnSync('/usr/bin/defaults', ['delete', name]); }
  assert.match(under(rulesFor(at, '/bin/ls'), '/bin/ls', '/Library/Keychains').stderr, /Operation not permitted/);
  assert.match(under(rulesFor(at, '/usr/bin/head'), '/usr/bin/head', '-c', '1', '/Library/Keychains/System.keychain').stderr, /Operation not permitted/);
});
