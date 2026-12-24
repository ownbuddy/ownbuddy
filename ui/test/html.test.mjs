import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tooBigNote, html, raw, isSafe, table, section, subsection, subnav, strip } from '../src/html.mjs';
import { layout, careerPage } from '../src/shell.mjs';
import * as H from '../src/html.mjs';

test('fake safe objects are escaped', () => {
  assert.equal(html`${{ __html: '<b>' }}`.__html, '[object Object]');
  const proto = Object.create(raw('x'));
  Object.defineProperty(proto, '__html', { value: '<i>' });
  assert.equal(isSafe(proto), false);
  assert.ok(!html`${proto}`.__html.includes('<i>'));
  assert.equal(isSafe(raw('a')), true);
});

test('raw and nested html pass through', () => {
  assert.equal(html`<p>${raw('<b>x</b>')}</p>`.__html, '<p><b>x</b></p>');
  assert.equal(html`<p>${html`<i>${'<a>'}</i>`}</p>`.__html, '<p><i>&lt;a&gt;</i></p>');
});

test('table is stacked and cells carry data-label', () => {
  const out = table(['Name', 'Due'], [['A', '1']]).__html;
  assert.match(out, /<table class="stack">/);
  assert.match(out, /<td data-label="Name">A<\/td>/);
  assert.match(out, /<td data-label="Due">1<\/td>/);
  assert.match(table(['A'], []).__html, /Nothing here yet/);
});

test('too-big error gives the too-big note, other errors the generic one', () => {
  const big = Object.assign(new Error('x'), { code: 'OWNBUDDY_TOO_BIG', file: 'a.md' });
  const out = section('X', () => { throw big; }).__html;
  assert.match(out, /too big to show \(over 5 MB\)[^<]*a\.md/);
  assert.match(subsection('Y', () => { throw big; }).__html, /too big/);
  assert.equal(tooBigNote('a.md').__html, '<p class="note">This file is too big to show (over 5 MB), so it was skipped: a.md.</p>');
});

test('real file errors give the could-not-be-read note, coding mistakes are rethrown', (t) => {
  t.mock.method(console, 'error', () => {});
  for (const code of ['ENOENT', 'EACCES', 'EISDIR', 'EPERM']) {
    const out = section('X', () => { throw Object.assign(new Error('nope'), { code }); }).__html;
    assert.match(out, /could not be read/, code);
  }
  assert.ok(console.error.mock.calls.length >= 4);
  assert.throws(() => section('X', () => { throw new TypeError('boom'); }), /boom/);
  assert.throws(() => subsection('Y', () => { throw new Error('boom'); }), /boom/);
});

test('table with stack false has no stack class', () => {
  const out = table(['A', 'B'], [['1', '2']], 'none', { stack: false }).__html;
  assert.match(out, /<table>/);
  assert.doesNotMatch(out, /stack/);
  assert.match(out, /<td data-label="A">1<\/td>/);
});

// The part of the page inside the first <nav class="cls"> ... </nav>, or '' when there is none.
const navPart = (out, cls) => {
  const i = out.indexOf(`<nav class="${cls}"`);
  return i < 0 ? '' : out.slice(i, out.indexOf('</nav>', i));
};
// CV, Analytics and History are printed twice (row and fold); only one copy is ever shown, so each address counts once.
const currentIn = (path, cls) => [...new Set([...navPart(layout({ title: 'T', body: '', path }).__html, cls)
  .matchAll(/<a [^>]*href="([^"]*)"[^>]*aria-current="(?:page|true)"/g)].map((m) => m[1]))];

test('the top bar marks the current module and the Career row marks the current page', () => {
  assert.deepEqual(currentIn('/career', 'modbar'), ['/career']);
  assert.deepEqual(currentIn('/career/applications/12', 'modbar'), ['/career']);
  assert.deepEqual(currentIn('/', 'modbar'), ['/']);
  assert.deepEqual(currentIn('/letters', 'modbar'), ['/letters']);
  assert.deepEqual(currentIn('/careers', 'modbar'), []);
  assert.deepEqual(currentIn('', 'modbar'), []);
  assert.deepEqual(currentIn('/career', 'sec'), ['/career']);
  assert.deepEqual(currentIn('/career/applications', 'sec'), ['/career/applications']);
  assert.deepEqual(currentIn('/career/applications/12', 'sec'), ['/career/applications']);
  assert.deepEqual(currentIn('/career/actions', 'sec'), ['/career/history']);
  assert.deepEqual(currentIn('/career/follow-ups', 'sec'), ['/career/follow-ups']);
  assert.deepEqual(currentIn('/career/runs', 'sec'), ['/career/runs']); // inside the More fold
  assert.deepEqual(currentIn('/letters', 'sec'), []);
});

test('the module of a path sets the colour class on the body', () => {
  const body = (path) => layout({ title: 'T', body: '', path }).__html.match(/<body class="([^"]*)"/)[1];
  assert.equal(body('/'), 'mod-home');
  assert.equal(body('/career/applications/3'), 'mod-career');
  assert.equal(body('/people'), 'mod-people');
  assert.equal(body('/unknown'), 'mod-home');
});

test('layout has the top bar, the date line, the phone bottom bar and drawer, the scripts and no inline style', () => {
  const out = layout({ title: 'T', body: html`<p>x</p>`, path: '/learn', today: '2026-12-10' }).__html;
  for (const l of ['Home', 'Job hunt', 'Study notes', 'Documents', 'Reminders', 'Expenses', 'Friends &amp; family', 'Project', 'Light or dark']) assert.ok(out.includes(`>${l}<`), l);
  assert.match(out, /<header class="topnav">/);
  assert.match(out, /<time class="today-d" datetime="2026-12-10">Thursday 10 December<\/time>/);
  assert.match(out, /<nav class="bottombar" aria-label="Quick">/);
  assert.match(out, /href="#more-menu"/);
  assert.match(out, /<nav class="drawer" id="more-menu"/);
  assert.match(out, /<html lang="en" data-theme="light">/);
  assert.match(out, /<script src="\/static\/copy\.js" defer><\/script>/);
  assert.match(out, /<button id="theme-toggle"[^>]*hidden/);
  assert.doesNotMatch(out, /\sstyle=/);
  assert.doesNotMatch(out, /https?:\/\//);
  assert.doesNotMatch(out, /class="sec"/); // the section row is only on Career paths
  assert.match(layout({ title: 'T', body: '', path: '/career/nope' }).__html, /class="sec"/);
});

test('careerPage puts the header first, then the section row with a More fold and an Ask link', () => {
  const r = careerPage('/career/inbox', { title: 'Inbox', header: html`<h1>Inbox</h1>`, body: html`<p>b</p>` });
  assert.equal(r.title, 'Inbox');
  const out = r.body.__html;
  assert.match(out, /^<div class="career-shell"><div class="career-main"><h1>Inbox<\/h1><nav class="sec" aria-label="Job hunt">/);
  assert.match(out, /<a href="\/career\/inbox" aria-current="page">Inbox<\/a>/);
  assert.equal(out.match(/aria-current/g).length, 1);
  // CV, Analytics and History are printed in the row and in the fold; the stylesheet shows one copy of each
  assert.match(out, /<a class="row-1" href="\/career\/cv">CV<\/a><a class="row-2" href="\/career\/analytics">Analytics<\/a><a class="row-3" href="\/career\/history">History<\/a><details class="more"><summary>More<\/summary><div class="more-list"><a class="fold-1" href="\/career\/cv">CV<\/a>.*<a class="fold-3" href="\/career\/history">History<\/a><a href="\/career\/runs">Runs<\/a>/);
  assert.match(out, /<a class="btn btn-quiet btn-sm sec-ask" href="\/career\/assistant\?page=%2Fcareer%2Finbox">.*?Ask<\/a><\/nav><p>b<\/p><\/div><\/div>$/);
  assert.doesNotMatch(careerPage('/career/assistant', { title: 'A' }).body.__html, /sec-ask/);
  // a page inside the fold shows its name on the More button
  assert.match(careerPage('/career/runs', { title: 'R' }).body.__html, /<details class="more cur"><summary>More<span class="more-now">: Runs<\/span><\/summary>/);
  assert.match(careerPage('/career/cv', { title: 'C' }).body.__html, /<details class="more cur cur-1"><summary>More<span class="more-now">: CV<\/span>/);
});

test('subsection and subnav', () => {
  assert.match(subsection('Part', () => html`<p>ok</p>`).__html, /<h3>Part<\/h3><p>ok<\/p>/);
  const nav = subnav([['/a', 'A'], ['/b', 'B']], '/b').__html;
  assert.match(nav, /<a href="\/a">A<\/a>/);
  assert.match(nav, /<a href="\/b" aria-current="page">B<\/a>/);
});

test('card is gone', () => assert.equal(H.card, undefined));

test('strip makes one strip-item per pair and escapes values', () => {
  const out = strip([['Total', 12], ['Average', '<b>x</b>'], ['Safe', raw('<em>3</em>')]]).__html;
  assert.match(out, /^<div class="strip">/);
  assert.equal(out.match(/class="strip-item"/g).length, 3);
  assert.match(out, /<span class="strip-value">12<\/span> <span class="strip-label">Total<\/span>/);
  assert.ok(out.includes('&lt;b&gt;x&lt;/b&gt;'));
  assert.ok(out.includes('<em>3</em>'));
});

test('tabs mark the current one and show counts', async () => {
  const { tabs, details, CAREER_MENU } = await import('../src/html.mjs');
  const out = tabs([['all', 'ALL', 12, '/p'], ['x', '<X>', null, '/p?s=x']], 'all').__html;
  assert.match(out, /<a href="\/p" aria-current="page">ALL <span class="tab-count">12<\/span><\/a>/);
  assert.match(out, /<a href="\/p\?s=x">&lt;X&gt;<\/a>/);
  assert.match(details('Sum <b>', html`<p>body</p>`).__html, /^<details class="fold"><summary>Sum &lt;b&gt;<\/summary><p>body<\/p><\/details>$/);
  assert.match(details('S', 'x', { open: true }).__html, /<details class="fold" open>/);
  assert.deepEqual(CAREER_MENU.map((m) => m[1]), ['Today', 'Pipeline', 'Inbox', 'Follow-ups', 'Find jobs', 'Apply for me', 'Runs', 'Analytics', 'CV', 'Design', 'Portals', 'Documents', 'Assistant', 'History', 'Settings']);
  assert.equal(CAREER_MENU[1][0], '/career/applications');
  assert.equal(CAREER_MENU[3][0], '/career/follow-ups');
});

test('every top bar item has an aria-hidden icon and a text label; the Career row has all fifteen pages', () => {
  const out = layout({ title: 'T', body: '', path: '/career' }).__html;
  const top = out.slice(out.indexOf('<header class="topnav">'), out.indexOf('</header>'));
  const links = [...top.matchAll(/<a [^>]*class="nav-item[^>]*>.*?<\/a>|<button[^>]*class="nav-item[^>]*>.*?<\/button>/gs)].map((m) => m[0]);
  assert.equal(links.length, 13); // nine modules, the mask button, the theme button, the Tasks link and the settings gear
  for (const l of links) {
    assert.match(l, /<svg class="i"[^>]*aria-hidden="true"[^>]*><(?!\/svg)/, l);
    assert.match(l, /[A-Za-z]{4}/);
  }
  const row = navPart(out, 'sec');
  assert.equal(new Set([...row.matchAll(/href="(\/career[^"?]*)"/g)].map((m) => m[1])).size, 15);
});
