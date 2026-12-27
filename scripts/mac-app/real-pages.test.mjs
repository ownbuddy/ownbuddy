// The pages in the window, on a Mac only, with the test build: the window rules of 9.5, files in and out, the menus,
// a recording that must not be lost, and "Before you start". The life of the app is in real.test.mjs.
// Ports 3186 to 3189. No microphone is used: the made-up page warns before leaving as speak.js does.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SOURCE_DIR } from './place.mjs';
import { alive, driven, skip, sleep, until } from './real-world.mjs';

test('Rules.swift: hosts, ports, localhost, kinds of answers, odd file names and outside calls', { skip }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mac-app-rules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'main.swift'), `import Foundation
let cases = try! JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile()) as! [[String]]
for c in cases {
    switch c[0] {
    case "place":
        switch Rules.place(URL(string: c[1])!, port: 3180, mainFrame: c[2] == "main") {
        case .inside: print("inside")
        case .rewrite(let url): print("rewrite \\(url.absoluteString)")
        case .outside: print("outside")
        case .refused: print("refused")
        }
    case "ours": print(Rules.isOurs(scheme: c[1], host: c[2], port: Int(c[3])!, ourPort: 3180))
    case "kind": print(Rules.kind(mime: c[1], disposition: c[2], canShow: c[3] == "yes"))
    case "name": print(Rules.safeName(c[1]))
    case "free": let there = Set(c.dropFirst(2)); print(Rules.freeName(c[1], taken: { there.contains($0) }))
    default: print(Rules.deepLink(URL(string: c[1])!, port: 3180)?.absoluteString ?? "no")
    }
}
`);
  execFileSync('/usr/bin/xcrun', ['swiftc', '-warnings-as-errors', '-o', join(dir, 'rules'), join(SOURCE_DIR, 'Rules.swift'), join(dir, 'main.swift')]);
  const us = 'http://127.0.0.1:3180';
  const cases = [
    [['place', `${us}/tasks`, 'main'], 'inside'],
    [['place', `${us}/tasks`, 'frame'], 'refused'],
    [['place', 'about:blank', 'main'], 'inside'],
    [['place', 'http://localhost:3180/a?b=1', 'main'], 'rewrite http://127.0.0.1:3180/a?b=1'],
    [['place', 'http://localhost:3180/', 'frame'], 'refused'],
    [['place', 'http://localhost:3181/', 'main'], 'outside'],
    [['place', 'http://127.0.0.1:3181/', 'main'], 'outside'],
    [['place', 'http://127.0.0.1/', 'main'], 'outside'],
    [['place', 'https://127.0.0.1:3180/', 'main'], 'outside'],
    [['place', 'http://127.0.0.1.example.com:3180/', 'main'], 'outside'],
    [['place', 'http://127.0.0.1:3180@example.com/', 'main'], 'outside'],
    [['place', 'https://example.com/', 'main'], 'outside'],
    [['place', 'mailto:someone@example.com', 'main'], 'outside'],
    [['place', 'tel:+000', 'main'], 'outside'],
    [['place', 'file:///etc/hosts', 'main'], 'refused'],
    [['place', 'data:text/html,x', 'main'], 'refused'],
    [['place', 'javascript:alert(1)', 'main'], 'refused'],
    [['place', 'ownbuddy:tasks', 'main'], 'refused'],
    [['ours', 'http', '127.0.0.1', '3180'], 'true'],
    [['ours', 'http', 'localhost', '3180'], 'false'],
    [['ours', 'http', '::1', '3180'], 'false'],
    [['ours', 'http', '127.0.0.1', '3181'], 'false'],
    [['kind', 'application/pdf', 'inline; filename="a.pdf"', 'yes'], 'pdf'],
    [['kind', 'application/pdf', 'attachment; filename="a.pdf"', 'yes'], 'download'],
    [['kind', 'text/calendar', 'Attachment', 'yes'], 'download'],
    [['kind', 'application/zip', '', 'no'], 'download'],
    [['kind', 'text/html', '', 'yes'], 'page'],
    [['name', '../../etc/.hidden.ics'], 'hidden.ics'],
    [['name', '..'], 'download'],
    [['name', ''], 'download'],
    [['name', 'a\\b\\evil.command'], 'evil.command'],
    [['name', 'inv\u202Efdp.exe\n'], 'invfdp.exe'],
    [['name', 'C:report.pdf'], 'C-report.pdf'],
    [['name', `${'ä'.repeat(300)}.pdf`], `${'ä'.repeat(100)}.pdf`],
    [['free', 'a.ics'], 'a.ics'],
    [['free', 'a.ics', 'a.ics', 'a 2.ics'], 'a 3.ics'],
    [['free', 'notes', 'notes'], 'notes 2'],
    [['link', `${us}/tasks`], `${us}/tasks`],
    [['link', `${us}/tasks?x=1`], 'no'],
    [['link', `${us}/tasks/../settings`], 'no'],
    [['link', `${us}/tasks#x`], 'no'],
    [['link', `${us}/settings`], 'no'],
    [['link', 'http://localhost:3180/tasks'], 'no'],
    [['link', 'http://127.0.0.1:3181/tasks'], 'no'],
    [['link', 'http://someone@127.0.0.1:3180/tasks'], 'no'],
    [['link', 'https://example.com/tasks'], 'no'],
    [['link', 'file:///tasks'], 'no'],
  ];
  const out = spawnSync(join(dir, 'rules'), { input: JSON.stringify(cases.map((c) => c[0])), encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(out.stdout.trim().split('\n').map((line, i) => [cases[i][0], line]), cases);
});

// A made-up Ownbuddy with the few things the pages do. Every request is written to requests.log.
const SERVER = `const { createServer } = await import('node:http');
const { appendFileSync, readFileSync, writeFileSync } = await import('node:fs');
const { spawn } = await import('node:child_process');
appendFileSync('pids.log', process.pid + '\\n');
const port = Number(process.env.PORT);
const pdf = (words, links = []) => {
  const stream = 'BT /F1 24 Tf 60 750 Td (' + words + ') Tj ET';
  const boxes = links.map((to, i) => '<</Type/Annot/Subtype/Link/Rect[60 ' + (640 - i * 60) + ' 500 ' + (680 - i * 60) + ']/Border[0 0 0]/A<</S/URI/URI(' + to + ')>>>>').join(' ');
  const parts = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R/Annots[' + boxes + ']>>',
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>', '<</Length ' + stream.length + '>>stream\\n' + stream + '\\nendstream'];
  let text = '%PDF-1.4\\n'; const at = [];
  parts.forEach((p, i) => { at.push(text.length); text += (i + 1) + ' 0 obj\\n' + p + '\\nendobj\\n'; });
  const xref = text.length;
  text += 'xref\\n0 6\\n0000000000 65535 f \\n' + at.map((n) => String(n).padStart(10, '0') + ' 00000 n \\n').join('');
  return Buffer.from(text + 'trailer<</Size 6/Root 1 0 R>>\\nstartxref\\n' + xref + '\\n%%EOF\\n');
};
const LINKS = () => ['https://example.com/from-pdf', 'ssh://example.invalid', 'shortcuts://nothing', 'http://127.0.0.1:' + port + '/letters', 'http://localhost:' + port + '/tasks'];
const HEAD = "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'>"
  + "<script>window.maskAtStart = localStorage.getItem('ownbuddy-ui-mask')</script>"
  + "<style>body{font:15px system-ui;margin:24px}a,button,input{margin:4px}</style>";
const links = [['pdf', '/cv.pdf'], ['newpdf', '/cv.pdf', 'target=_blank'], ['links', '/links.pdf'], ['long', '/long.pdf'], ['pdffile', '/cv.pdf?download'], ['ics', '/cal.ics'],
  ['odd', '/odd.ics'], ['bin', '/data.bin'], ['named', '/plain.txt', 'download=named.txt'], ['cut', '/cut.ics'], ['away', '/away', 'download'],
  ['out', 'https://example.com/a'], ['newout', 'https://example.com/b', 'target=_blank'], ['mail', 'mailto:someone@example.com'],
  ['tel', 'tel:+000'], ['other', 'ownbuddy:tasks'], ['file', 'file:///etc/hosts'], ['datalink', 'data:text/html,x'],
  ['local', 'http://localhost:' + port + '/letters'], ['newin', '/letters', 'target=_blank'], ['next', '/letters'], ['jump', '#end']];
const home = HEAD + '<title>Home - Ownbuddy</title><h1>Made-up Ownbuddy</h1><p>'
  + links.map(([id, href, more]) => '<a id=' + id + ' href="' + href + '" ' + (more || '') + '>' + id + '</a>').join(' ')
  + '</p><p>The needle is here.</p><input id=typed aria-label=typed>'
  + "<form method=post action=/sent><input name=words value=x><button id=send>Send</button></form>"
  + "<form method=post action=/make-pdf><button id=postpdf>PDF by form</button></form>"
  + "<form method=post action=/make-file><button id=postfile>File by form</button></form>"
  + "<form method=post action=/upload enctype=multipart/form-data><input type=file id=one name=one><input type=file id=many name=many multiple><button id=up>Upload</button></form>"
  + "<button id=keys-open onclick=\\"this.dataset.pressed='yes'\\">?</button>"
  + "<button id=record onclick=\\"window.kept='recording'; window.addEventListener('beforeunload', window.warn = (e) => { e.preventDefault(); e.returnValue = ''; })\\">Record</button>"
  + '<div style=height:1600px></div><p id=end>End</p>';
const server = createServer((q, r) => {
  const url = new URL(q.url, 'http://x');
  const body = [];
  q.on('data', (d) => body.push(d));
  q.on('end', () => {
    if (url.pathname !== '/mac-app/state') appendFileSync('requests.log', q.method + ' ' + q.url + '\\n');
    const send = (type, what, more = {}) => { r.writeHead(200, { 'content-type': type, ...more }); r.end(what); };
    const file = (name, type, what) => send(type, what, { 'content-disposition': 'attachment; filename="' + name + '"' });
    switch (url.pathname) {
      case '/mac-app/state': {
        let tasks = 0;
        try { tasks = Number(readFileSync('tasks', 'utf8')); } catch {}
        const token = q.headers['x-ownbuddy-app'];
        return send('application/json', JSON.stringify({ v: 1, run: String(process.pid), mine: token === process.env.OWNBUDDY_APP_TOKEN, tasks }));
      }
      case '/cv.pdf': return url.search ? file('cv.pdf', 'application/pdf', pdf('Made-up CV'))
        : send('application/pdf', pdf('Made-up CV'), { 'content-disposition': 'inline; filename="cv.pdf"' });
      case '/links.pdf': return send('application/pdf', pdf('Links', LINKS()), { 'content-disposition': 'inline; filename="links.pdf"' });
      case '/long.pdf': return send('application/pdf', pdf('Long'), { 'content-disposition': 'inline; filename="' + 'Made-up-CV-'.repeat(9) + 'x.pdf"' });
      case '/make-pdf': return send('application/pdf', pdf('Made by a form'), { 'content-disposition': 'inline; filename="form.pdf"' });
      case '/make-file': return file('form.csv', 'text/csv', 'a,b');
      case '/cal.ics': return file('cal.ics', 'text/calendar', 'BEGIN:VCALENDAR');
      case '/odd.ics': return file('../../.odd.ics', 'text/calendar', 'ODD');
      case '/data.bin': return send('application/octet-stream', 'bin');
      case '/plain.txt': return send('text/plain', 'plain');
      case '/cut.ics': r.writeHead(200, { 'content-type': 'text/calendar', 'content-disposition': 'attachment; filename="cut.ics"', 'content-length': '1000' });
        r.write('half'); return setTimeout(() => r.destroy(), 200);
      case '/away': r.writeHead(302, { location: 'http://localhost:1/x' }); return r.end();
      case '/upload': return send('text/html', HEAD + '<title>Sent - Ownbuddy</title><p id=got>'
        + [...Buffer.concat(body).toString().matchAll(/filename="([^"]*)"/g)].map((m) => m[1]).join(',') + '</p>');
      case '/restart':
        r.end(); server.close(); server.closeAllConnections();
        return setTimeout(() => {
          spawn(process.execPath, ['ui/server.mjs'], { detached: true, stdio: 'ignore', env: process.env }).unref();
          process.exit(0);
        }, 12000);
      case '/': return send('text/html; charset=utf-8', home);
      default: return send('text/html; charset=utf-8', HEAD + '<title>' + url.pathname.slice(1) + ' - Ownbuddy</title><h1>' + url.pathname + '</h1><a id=back href=/>Home</a>');
    }
  });
});
server.listen(port, '127.0.0.1');
`;

describe('the pages in the window, driven', { skip }, () => {
  const the = driven(SERVER, [3186, 3189]);
  const { world, open, shoot, lastPid } = the;
  afterEach(() => the.clear()); // a test that failed must not keep its port
  const downloads = () => join(the.appDir, 'Downloads');
  const requests = (w) => readFileSync(join(w.folder, 'requests.log'), 'utf8').trim().split('\n');
  const click = (app, id) => app.js(`document.getElementById('${id}').click(); return 1`);
  const path = (s) => s.address.replace(/^http:\/\/127\.0\.0\.1:\d+/, '');
  const ready = async (app) => {
    await app.on('page');
    await app.js('localStorage.clear(); return 1');
  };
  // Home with something typed and scrolled down, then: nothing of it may change.
  const fill = (app) => app.js("document.getElementById('typed').value = 'half a form'; window.scrollTo(0, 300); window.mark = 'same page'; return 1");
  const untouched = async (app, what) => {
    assert.deepEqual(await app.js("return [document.getElementById('typed').value, Math.round(scrollY), window.mark]"), ['half a form', 300, 'same page'], what);
    assert.equal(path(await app.state()), '/', what);
  };
  const home = async (app, w) => {
    await app.js('window.old = true; return 1'); // Home may be shown already: wait for the new one
    await app.say('load', { url: `${w.url}/` });
    await until(async () => (await app.say('js', { code: "return !window.old && document.title === 'Home - Ownbuddy' && document.readyState === 'complete'" })).value === true, 'home');
  };
  const at = (app, address) => app.when((s) => s.screen === 'page' && !s.loading && path(s) === address, `at ${address}`);
  const asked = (app, title, what = '') => app.when((s) => s.dialog.title === title, `question ${title} ${what}`, 8000);
  const noQuestion = async (app, what) => {
    await sleep(600);
    assert.deepEqual((await app.state()).dialog, {}, what);
  };

  test('menus, Back and Forward, find, zoom, print and keyboard shortcuts', async () => {
    const w = world('menus');
    let app = open();
    await ready(app);
    const fullScreen = (await app.say('menus')).menus[3].at(-1).endsWith('fnF') ? 'fnF' : '⌃⌘F';
    const added = ['AutoFill', 'Start Dictation…', 'Emoji & Symbols ⌘']; // macOS adds these to Edit by itself
    assert.deepEqual((await app.say('menus')).menus.map((menu) => menu.filter((i) => !added.includes(i))), [
      ['Ownbuddy', 'About Ownbuddy', 'Settings… ⌘,', 'Hide Ownbuddy ⌘H', 'Hide Others ⌥⌘H', 'Show All', 'Quit Ownbuddy ⌘Q'],
      ['File', 'Save… ⌘S', 'Print… ⌘P', 'Close Window ⌘W'],
      ['Edit', 'Undo ⌘Z', 'Redo ⇧⌘Z', 'Cut ⌘X', 'Copy ⌘C', 'Paste ⌘V', 'Paste and Match Style ⌥⇧⌘V', 'Select All ⌘A', 'Find… ⌘F', 'Find Next ⌘G', 'Find Previous ⇧⌘G'],
      // Newer macOS shows its own key for full screen (the globe key and F) in place of ⌃⌘F.
      ['View', 'Reload ⌘R', 'Zoom In ⌘+', 'Zoom Out ⌘-', 'Actual Size ⌘0', `Enter Full Screen ${fullScreen}`],
      ['Go', 'Back ⌘[', 'Forward ⌘]', 'Home ⇧⌘H', 'Tasks ⇧⌘T', 'Open in Browser'],
      ['Window', 'Minimize ⌘M', 'Zoom', 'Ownbuddy ⌘1', 'Bring All to Front'],
      ['Help', 'Keyboard Shortcuts', 'Report a Problem'],
    ]);

    for (const [item, address] of [['Settings…', '/settings'], ['Tasks', '/tasks'], ['Report a Problem', '/report'], ['Home', '/']]) {
      await app.menu(item);
      await at(app, address);
    }
    assert.deepEqual((await app.state()).history, [true, false]);
    await app.say('history', { name: 'back' });
    await at(app, '/report');
    await app.menu('Forward');
    await at(app, '/');
    await app.menu('Back');
    await at(app, '/report');
    await app.menu('Home');
    await at(app, '/');
    await app.menu('Open in Browser');
    await app.menu('Keyboard Shortcuts');
    assert.equal(await app.js("return document.getElementById('keys-open').dataset.pressed"), 'yes');
    assert.deepEqual((await app.state()).outside, [`${w.url}/`]);
    await app.menu('Print…');
    assert.deepEqual((await app.state()).prints, [`${w.url}/`]);

    await app.menu('Find…');
    assert.deepEqual((await app.state()).find, { words: '', said: '', buttons: ['Previous', 'Next', 'Done'] });
    await app.say('find', { words: 'needle' });
    await sleep(400);
    assert.equal((await app.state()).find.said, '');
    assert.equal(await app.js('return String(getSelection())'), 'needle');
    await app.say('find', { words: 'not on this page' });
    await app.when((s) => s.find.said === 'Not found', 'not found');
    await shoot(app, 'find-bar', { of: 'window' });
    await app.press('Done');
    assert.deepEqual((await app.state()).find, {});
    await shoot(app, 'title-bar', { of: 'frame' });

    await app.menu('Zoom In');
    assert.equal((await app.state()).zoom, 1.1);
    for (let i = 0; i < 12; i += 1) await app.menu('Zoom In');
    assert.equal((await app.state()).zoom, 3);
    for (let i = 0; i < 20; i += 1) await app.menu('Zoom Out');
    assert.equal((await app.state()).zoom, 0.5);
    await app.menu('Actual Size');
    await app.menu('Zoom Out');
    await app.quit();
    app = open();
    await app.on('page');
    assert.equal((await app.state()).zoom, 0.9);
    await app.menu('Actual Size');
    await app.quit();
  });

  test('where the window may go', async () => {
    const w = world('rules');
    const app = open();
    await ready(app);
    await fill(app);
    for (const id of ['other', 'file', 'datalink']) await click(app, id);
    await app.js("location.href = 'https://example.com/by-a-script'; return 1"); // not a click: nothing happens
    await app.js("const f = document.createElement('iframe'); f.src = '/letters'; document.body.append(f); return 1");
    await sleep(800);
    await untouched(app, 'refused');
    assert.deepEqual((await app.state()).outside, []);
    assert.equal(requests(w).includes('GET /letters'), false, 'no frame');
    for (const id of ['out', 'newout', 'mail', 'tel']) await click(app, id);
    await app.when((s) => s.outside.length === 4, 'four outside');
    assert.deepEqual((await app.state()).outside, ['https://example.com/a', 'https://example.com/b', 'mailto:someone@example.com', 'tel:+000']);
    await untouched(app, 'outside');
    await click(app, 'jump');
    await app.when((s) => path(s) === '/#end', 'jumped');
    await home(app, w);
    await click(app, 'local'); // localhost with our port: shown from 127.0.0.1
    await at(app, '/letters');
    await home(app, w);
    await click(app, 'newin'); // a new tab for one of our pages: the main window
    await at(app, '/letters');
    await app.quit();
  });

  test('a PDF opens in its own window and the page stays as it was', async () => {
    const w = world('pdf');
    const app = open();
    await ready(app);
    await fill(app);
    await click(app, 'pdf');
    let s = await app.when((x) => x.pdf.title, 'the PDF window');
    assert.deepEqual([s.pdf.title, s.pdf.pages, s.pdf.buttons], ['cv.pdf', 1, ['Save…', 'Print…']]);
    assert.match(s.pdf.words, /Made-up CV/);
    assert.equal(s.pdf.file.startsWith(the.appDir), false);
    await untouched(app, 'pdf link');
    await shoot(app, 'pdf-window', { of: 'pdf' });
    await app.press('Save…');
    await app.press('Save…');
    await app.press('Print…');
    s = await app.when((x) => x.saved.length === 2, 'saved twice');
    assert.deepEqual(s.saved, [join(downloads(), 'cv.pdf'), join(downloads(), 'cv 2.pdf')]);
    assert.equal(s.prints.length, 1);
    const temporary = s.pdf.file;
    await app.say('closePdf');
    await app.when((x) => !x.pdf.title, 'closed');
    assert.equal(existsSync(temporary), false);
    await untouched(app, 'after closing');

    await click(app, 'newpdf');
    await app.when((x) => x.pdf.title === 'cv.pdf', 'from a new tab link');
    await untouched(app, 'new tab PDF');
    await app.say('closePdf');

    const before = requests(w).length;
    await click(app, 'postpdf');
    s = await app.when((x) => x.pdf.title === 'form.pdf', 'from a form');
    assert.match(s.pdf.words, /Made by a form/);
    await untouched(app, 'form PDF');
    assert.deepEqual(requests(w).slice(before), ['POST /make-pdf']); // sent once, not asked for again
    await app.quit();
    await until(() => !existsSync(s.pdf.file), 'the read copy is removed at quit');
    for (const name of ['cv.pdf', 'cv 2.pdf']) rmSync(join(downloads(), name));
  });

  test('downloads: saved to Downloads, never over a file, and a failure says so', async () => {
    const w = world('downloads');
    const app = open();
    await ready(app);
    await fill(app);
    mkdirSync(downloads(), { recursive: true });
    writeFileSync(join(downloads(), 'cal.ics'), 'the old one');
    const saved = async (id, name) => {
      await click(app, id);
      let text;
      const s = await app.when((x) => (text = x.bar.text) === `Saved to Downloads: ${name}`, `saved ${name}`, 8000)
        .catch((e) => assert.fail(`${e.message}; the bar says ${text}`));
      assert.deepEqual(s.bar.buttons, ['Open', 'Show in Finder', 'Close']);
      return s;
    };
    await saved('ics', 'cal 2.ics');
    await shoot(app, 'download-bar', { of: 'window' });
    await saved('ics', 'cal 3.ics');
    assert.equal(readFileSync(join(downloads(), 'cal.ics'), 'utf8'), 'the old one');
    await saved('pdffile', 'cv.pdf');
    await saved('odd', '_.._.odd.ics'); // the server said "../../.odd.ics": no folder, no hidden file
    await saved('bin', 'data.bin');
    await saved('named', 'named.txt');
    await saved('postfile', 'form.csv');
    await untouched(app, 'downloads');
    await app.press('Open');
    await app.press('Show in Finder');
    let s = await app.state();
    assert.deepEqual([s.opened, s.revealed, s.pdf], [[join(downloads(), 'form.csv')], [join(downloads(), 'form.csv')], {}]);
    await app.press('Close');
    assert.deepEqual((await app.state()).bar, {});

    const failed = 'The file could not be saved. Allow Ownbuddy to use the Downloads folder in System Settings.';
    await click(app, 'cut'); // the server ends half way: no half file stays
    s = await app.when((x) => x.bar.text === failed, 'cut off');
    assert.deepEqual(s.bar.buttons, ['Open System Settings', 'Close']);
    assert.equal(existsSync(join(downloads(), 'cut.ics')), false);
    await app.press('Close');
    chmodSync(downloads(), 0o500);
    try {
      await click(app, 'ics');
      await app.when((x) => x.bar.text === failed, 'may not write');
      await shoot(app, 'download-failed', { of: 'window' });
      await app.press('Open System Settings');
      assert.match((await app.state()).outside[0], /^x-apple\.systempreferences:/);
    } finally { chmodSync(downloads(), 0o700); }
    await app.press('Close');
    const count = readdirSync(downloads()).length;
    await click(app, 'away'); // sent on to another place: given up
    await sleep(1500);
    assert.equal(readdirSync(downloads()).length, count);
    await untouched(app, 'after failures');
    await app.quit();
    rmSync(downloads(), { recursive: true });
  });

  test('choosing files to upload, one and several, and the page questions', async () => {
    const w = world('upload');
    const app = open();
    await ready(app);
    const files = ['letter one.txt', 'bank.csv'].map((n) => join(the.base, n));
    files.forEach((f) => writeFileSync(f, 'made up'));
    await app.say('files', { paths: files });
    const chosen = (id) => app.js(`return [...document.getElementById('${id}').files].map((f) => f.name)`);
    await click(app, 'one');
    await until(async () => (await chosen('one')).length, 'one chosen');
    assert.deepEqual(await chosen('one'), ['letter one.txt']);
    await click(app, 'many');
    await until(async () => (await chosen('many')).length, 'several chosen');
    assert.deepEqual(await chosen('many'), ['letter one.txt', 'bank.csv']);
    assert.deepEqual((await app.state()).panels, [false, true]);
    await click(app, 'up');
    await at(app, '/upload');
    assert.equal(await app.js("return document.getElementById('got').textContent"), 'letter one.txt,letter one.txt,bank.csv');
    await home(app, w);

    const answer = async (code, button, expected) => {
      await app.js(`window.answer = 'none'; setTimeout(() => { window.answer = String(${code}); }, 100); return 1`);
      const s = await asked(app, 'Ownbuddy');
      assert.equal(s.dialog.text, 'Sure?');
      if (button) await app.press(button); else await app.say('escape');
      await until(async () => (await app.js('return window.answer')) === expected, `${code} ${button} gives ${expected}`);
    };
    await answer("confirm('Sure?')", 'OK', 'true');
    await answer("confirm('Sure?')", 'Cancel', 'false');
    await answer("confirm('Sure?')", null, 'false');
    await answer("alert('Sure?')", 'OK', 'undefined');
    assert.equal(await app.js("return prompt('Sure?')"), null);
    await app.quit();
  });

  const recording = async (app, w) => {
    await home(app, w);
    await click(app, 'record');
    await fill(app);
  };
  const still = async (app, what) => {
    await untouched(app, what);
    assert.equal(await app.js('return window.kept'), 'recording', what);
  };

  test('a recording is not lost by Close', async () => {
    const w = world('close');
    const app = open();
    await ready(app);
    await app.menu('Tasks');
    await at(app, '/tasks');
    await recording(app, w);
    await app.say('close');
    let s = await asked(app, 'Your recording is not saved yet');
    assert.deepEqual([s.dialog.text, s.dialog.buttons], ['If you close the window, this recording is lost.', ['Keep it', 'Close and lose it']]);
    await shoot(app, 'close-recording', { of: 'dialog' });
    await app.say('escape');
    await app.when((x) => !x.dialog.title, 'kept');
    await still(app, 'Escape keeps it');
    await app.say('close');
    await asked(app, 'Your recording is not saved yet');
    await app.press('Keep it');
    await still(app, 'Keep it');
    await app.say('close');
    await asked(app, 'Your recording is not saved yet');
    await app.press('Close and lose it');
    await app.when((x) => x.screen === 'closed' && x.address === 'about:blank', 'closed, the page emptied');
    await app.say('reopen');
    await at(app, '/');
    assert.equal(await app.js('return window.kept ?? null'), null);
    await app.menu('Back');
    await at(app, '/tasks'); // the empty page left nothing in the history
    await app.say('close'); // nothing to lose: no question
    await app.when((x) => x.screen === 'closed', 'closed at once');
    await app.quit();
  });

  test('a recording is not lost by a link, a form, Reload, Back or a menu; files and outside links ask nothing', async () => {
    const w = world('leave');
    const app = open();
    await ready(app);
    await app.menu('Tasks');
    await at(app, '/tasks');
    await recording(app, w);
    for (const id of ['out', 'newout', 'mail']) await click(app, id);
    await click(app, 'ics');
    await app.when((x) => x.bar.text, 'downloaded');
    await click(app, 'pdf');
    await app.when((x) => x.pdf.title, 'PDF');
    await click(app, 'newpdf');
    await noQuestion(app, 'files and outside links');
    await app.say('closePdf');
    await app.press('Close');
    await still(app, 'after files');

    const before = requests(w).length;
    const stays = async (what, act) => {
      await act();
      const s = await asked(app, 'Leave this page?', what);
      assert.deepEqual([s.dialog.text, s.dialog.buttons], ['The recording on this page is lost if you leave.', ['Stay', 'Leave']], what);
      await app.press('Stay');
      await app.when((x) => !x.dialog.title, `${what}: stayed`);
      await sleep(300);
      await still(app, what);
    };
    await stays('a link', () => click(app, 'next'));
    await stays('a new tab link', () => click(app, 'newin'));
    await stays('a form', () => click(app, 'send'));
    await stays('a form that answers with a file', () => click(app, 'postfile')); // not known before it is sent
    await stays('Reload', () => app.menu('Reload'));
    await stays('Back', () => app.menu('Back'));
    await stays('the Back button', () => app.say('history', { name: 'back' }));
    await stays('a page script going back', () => app.js('setTimeout(() => history.back(), 0); return 1'));
    await stays('a menu', () => app.menu('Settings…'));
    assert.equal(requests(w).slice(before).includes('POST /sent'), false, 'the form was not sent');
    await click(app, 'next');
    await asked(app, 'Leave this page?');
    await shoot(app, 'leave-page', { of: 'dialog' });
    await app.say('escape');
    await app.when((x) => !x.dialog.title, 'Escape stays');
    await still(app, 'Escape');
    await click(app, 'jump'); // a jump inside the page asks nothing
    await noQuestion(app, 'a jump in the page');
    assert.equal(await app.js('return window.kept'), 'recording');

    await app.js("window.removeEventListener('beforeunload', window.warn); return 1");
    for (const [what, act, address] of [['a link', () => click(app, 'next'), '/letters'], ['a form', () => click(app, 'send'), '/sent'],
      ['Back', () => app.menu('Back'), null], ['a menu', () => app.menu('Settings…'), '/settings'], ['Reload', () => app.menu('Reload'), '/']]) {
      await recording(app, w);
      await act();
      await asked(app, 'Leave this page?', `${what}, to leave`);
      await app.press('Leave');
      if (address) await app.when((x) => path(x) === address && !x.loading && !x.dialog.title, `${what}: left`);
      await until(async () => (await app.js('return window.kept ?? null')) === null, `${what}: gone`);
      await noQuestion(app, `${what}: asked once`);
    }
    await app.quit();
  });

  test('a recording is not lost by Quit; a running task is asked about after it', async () => {
    const w = world('quit');
    let app = open();
    await ready(app);
    await recording(app, w);
    const pid = lastPid(w.folder);
    writeFileSync(join(w.folder, 'tasks'), '2');
    await app.say('quit');
    let s = await asked(app, 'Your recording is not saved yet');
    assert.deepEqual([s.dialog.text, s.dialog.buttons], ['If you quit, this recording is lost.', ['Keep it', 'Quit and lose it']]);
    await shoot(app, 'quit-recording', { of: 'dialog' });
    await app.press('Keep it');
    await app.when((x) => x.phase === 'up' && !x.dialog.title, 'still open');
    await still(app, 'Keep it');

    await app.say('quit');
    await asked(app, 'Your recording is not saved yet');
    await app.press('Quit and lose it');
    s = await asked(app, 'A task is still running', 'first');
    assert.deepEqual([s.dialog.text, s.dialog.buttons], [
      'If you quit, it stops before it is finished. To let it finish, close the window instead. Ownbuddy keeps working.', ['Close window', 'Quit anyway', 'Cancel']]);
    await shoot(app, 'task-running', { of: 'dialog' });
    await app.press('Cancel');
    await app.when((x) => x.phase === 'up' && !x.dialog.title, 'cancelled');
    await still(app, 'Cancel after Quit and lose it keeps the recording');

    await app.say('quit');
    await asked(app, 'Your recording is not saved yet');
    await app.press('Quit and lose it');
    await asked(app, 'A task is still running', 'second');
    await app.press('Close window');
    await app.when((x) => x.screen === 'closed' && x.phase === 'up' && x.address === 'about:blank', 'the window closed, the app stays');
    assert.equal(alive(pid), true);
    await app.say('quit'); // nothing is recorded any more: only the task
    await asked(app, 'A task is still running', 'after Close window');
    await app.press('Quit anyway');
    await app.ended();
    await until(() => !alive(pid), 'the server stopped');

    writeFileSync(join(w.folder, 'tasks'), '0');
    app = open();
    await ready(app);
    await app.say('quit'); // nothing to lose: at once
    await app.ended();
  });

  test('the server ends and starts again behind a recording: the page is not loaded again', async () => {
    const w = world('again');
    const app = open();
    await ready(app);
    await recording(app, w);
    process.kill(lastPid(w.folder), 'SIGKILL');
    await app.on('stopped', 30000);
    await app.press('Start again');
    await app.on('page');
    await sleep(1000);
    await still(app, 'Start again');
    await app.say('quit');
    await asked(app, 'Your recording is not saved yet');
    await app.press('Quit and lose it');
    await app.ended();
    await until(() => !alive(lastPid(w.folder)), 'stopped');
  });

  test('after an Undo to a version without app.sh an open window goes on working, and Quit leaves it', async () => {
    const w = world('undo');
    const app = open();
    await ready(app);
    const first = lastPid(w.folder);
    rmSync(join(w.folder, 'scripts', 'launcher', 'app.sh'));
    await fetch(`${w.url}/restart`, { headers: { connection: 'close' } });
    await app.on('restarting');
    await app.on('page', 30000);
    assert.notEqual(lastPid(w.folder), first);
    await click(app, 'next');
    await at(app, '/letters');
    await app.say('close');
    await app.say('reopen');
    await at(app, '/letters');
    await app.quit();
    assert.equal(alive(lastPid(w.folder)), true);
    process.kill(lastPid(w.folder), 'SIGKILL');
  });

  test('links inside a PDF follow the window rules', async () => {
    const w = world('pdf links');
    const app = open();
    await ready(app);
    await click(app, 'links');
    await app.when((x) => x.pdf.title === 'links.pdf', 'the PDF window');
    await sleep(500);
    const press = async (url) => { assert.equal((await app.say('pdfLink', { url })).ok, true, url); await sleep(700); };
    await press('https://example.com/from-pdf'); // first: it shows that the app, not macOS, gets the click
    assert.deepEqual((await app.state()).outside, ['https://example.com/from-pdf']);
    await press('ssh://example.invalid');
    await press('shortcuts://nothing');
    assert.deepEqual([(await app.state()).outside.length, path(await app.state())], [1, '/']);
    await press(`${w.url}/letters`);
    await at(app, '/letters');
    await press(`http://localhost:${w.port}/tasks`);
    await at(app, '/tasks');
    assert.equal((await app.state()).outside.length, 1);
    await app.quit();
  });

  // The page's script is busy, so it cannot answer whether it records.
  const busy = (app, ms) => app.js(`setTimeout(() => { const end = Date.now() + ${ms}; while (Date.now() < end); }, 50); return 1`);
  const closing = async (app, ms) => { await busy(app, ms); await sleep(200); await app.say('close'); };

  test('a busy page: waited for, then judged by its last answer, else asked about', async () => {
    const w = world('busy');
    const app = open();
    await ready(app);
    await recording(app, w);
    await closing(app, 2000); // answers within 3 seconds
    await asked(app, 'Your recording is not saved yet', 'a late answer');
    await app.press('Keep it');
    await closing(app, 6000); // no answer: what it said before counts
    await asked(app, 'Your recording is not saved yet', 'its last answer');
    await app.press('Keep it');
    await sleep(3500);

    await app.js("window.removeEventListener('beforeunload', window.warn); return 1");
    await home(app, w); // a new page without a recording: nothing is known of it
    await closing(app, 6000);
    await asked(app, 'Your recording is not saved yet', 'never answered');
    await app.press('Keep it');
    await sleep(3500);
    await app.say('close'); // it answers again: nothing to lose
    await app.when((x) => x.screen === 'closed', 'closed');
    await app.say('reopen');
    await closing(app, 6000); // its last answer was "nothing to lose"
    await app.when((x) => x.screen === 'closed', 'closed by its last answer');
    assert.deepEqual((await app.state()).dialog, {});
    await sleep(3500);
    await app.quit();
  });

  test('another program on the port after "Close and lose it": opening the window loads nothing from it', async () => {
    const w = world('dropped');
    const app = open();
    await ready(app);
    await recording(app, w);
    await app.say('close');
    await asked(app, 'Your recording is not saved yet');
    await app.press('Close and lose it');
    await app.when((x) => x.screen === 'closed' && x.address === 'about:blank', 'closed');
    const site = the.copy('a taking site');
    writeFileSync(join(site, 'web.mjs'), "const { appendFileSync } = await import('node:fs'); (await import('node:http')).createServer((q, r) => { appendFileSync('seen.log', q.url + '\\n'); r.end(); }).listen(Number(process.env.PORT), '127.0.0.1');");
    process.kill(lastPid(w.folder), 'SIGKILL');
    const theirs = await the.before(site, w.port, 'web.mjs');
    await app.say('reopen');
    await app.on('port', 40000);
    writeFileSync(join(site, 'seen.log'), '');
    await app.say('close');
    await app.say('reopen');
    await sleep(1000);
    assert.equal((await app.state()).address, 'about:blank');
    assert.equal(readFileSync(join(site, 'seen.log'), 'utf8'), '');
    theirs.kill();
    await app.quit();
  });

  test('a long PDF name is cut in the middle and never runs under the buttons', async () => {
    const w = world('long name');
    const app = open();
    await ready(app);
    await click(app, 'long');
    const name = `${'Made-up-CV-'.repeat(9)}x.pdf`;
    await app.when((x) => x.pdf.title === name, 'the PDF window');
    await app.say('size', { width: 390, height: 640 });
    await sleep(300);
    const { pdf } = await app.state();
    assert.deepEqual([pdf.tip, pdf.cut, pdf.clear], [name, 'middle', true]);
    await shoot(app, 'pdf-long-name', { of: 'pdf' });
    await app.quit();
  });

  test('at start, read copies left by an app that ended are removed; nothing else is', async (t) => {
    const temp = execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim();
    const gone = () => spawnSync('/usr/bin/true').pid;
    const named = (end) => join(temp, `ownbuddy-pdf-${end}`);
    const left = named(gone()); const link = named(gone()); const running = named(process.pid); const other = named(`${gone()}-kept`);
    const kept = join(the.base, 'linked to');
    t.after(() => [left, link, running, other].forEach((f) => rmSync(f, { recursive: true, force: true })));
    for (const dir of [left, running, other, kept]) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'a.pdf'), 'x'); }
    symlinkSync(kept, link);
    world('left over');
    const app = open();
    await app.on('page');
    assert.deepEqual([left, link, running, other, join(kept, 'a.pdf')].map((f) => existsSync(f)), [false, true, true, true, true]);
    await app.quit();
  });

  test('Before you start: only for somebody who used the browser, before any page, once', async () => {
    for (const [button, mask] of [['Hide private details', 'on'], ['Show everything', null]]) {
      const w = world(`first ${mask}`, { earlierUse: true });
      let app = open();
      let s = await app.on('before-you-start');
      assert.deepEqual([s.shown.title, s.shown.buttons, s.shown.primary, s.address], ['Before you start', ['Show everything', 'Hide private details'], 'Hide private details', '']);
      assert.equal(s.shown.text, 'The app does not remember two choices from your browser. It starts light, with private details showing. Should private details be hidden now? You can change this at any time with the eye button. The light or dark button is next to it.');
      assert.equal(existsSync(join(w.folder, 'pids.log')), false, 'nothing started');
      if (mask) await shoot(app, 'before-you-start');
      await app.press(button);
      await app.on('page');
      assert.equal(await app.js('return window.maskAtStart'), mask, 'set before the page scripts');
      await app.js('localStorage.clear(); location.reload(); return 1');
      await sleep(800);
      await app.on('page');
      assert.equal(await app.js('return window.maskAtStart'), null, 'only the first page');
      await app.quit();
      app = open();
      s = await app.on('page'); // not asked again
      assert.equal(s.address, `${w.url}/`);
      await app.quit();
    }
  });

  test('a clicked alert: open -a with the address shows Tasks, also when the app was not running; nothing else', async (t) => {
    const w = world('alert');
    const openApp = (address) => execFileSync('/usr/bin/open', ['-g', '-a', the.app, address]);
    const app = open();
    await ready(app);
    for (const address of [`${w.url}/settings`, `${w.url}/tasks?do=1`, 'https://example.com/tasks']) openApp(address);
    await sleep(2000);
    assert.equal(path(await app.state()), '/');
    openApp(`${w.url}/tasks`);
    await at(app, '/tasks');
    await app.say('close');
    openApp(`${w.url}/tasks`);
    await app.when((s) => s.screen === 'page' && path(s) === '/tasks', 'the window is back');
    await recording(app, w);
    openApp(`${w.url}/tasks`);
    await asked(app, 'Leave this page?');
    await app.press('Stay');
    await still(app, 'an alert click while recording');
    await app.say('quit');
    await asked(app, 'Your recording is not saved yet');
    await app.press('Quit and lose it');
    await app.ended();

    // Not running: opened as the Finder would, so the test can only see what reaches the server.
    const running = () => spawnSync('/usr/bin/pgrep', ['-f', the.binary], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean).map(Number);
    t.after(() => running().forEach((pid) => process.kill(pid, 'SIGKILL')));
    writeFileSync(join(w.folder, 'requests.log'), '');
    openApp(`${w.url}/tasks`);
    await until(() => requests(w).includes('GET /tasks'), 'Tasks after the start', 30000);
    assert.equal(requests(w).includes('GET /'), false, 'Tasks, not Home first');
    running().forEach((pid) => process.kill(pid, 'SIGKILL'));
    process.kill(lastPid(w.folder), 'SIGKILL');
  });
});
