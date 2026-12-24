import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initials, initialsBadge, avatarClass, scoreBadge, statusDot, statusClass, pageHeader, buttonLink, copyBlock } from '../src/components.mjs';
import { html, icon } from '../src/html.mjs';
import { STATUS_ORDER } from '../src/data/tracker.mjs';

const XSS = '<script>alert(1)</script>';

test('initials: two words, one word, symbols, empty', () => {
  assert.equal(initials('Acme Robotics GmbH'), 'AR');
  assert.equal(initials('7ZEHN3 Energy'), '7E');
  assert.equal(initials('birch'), 'BI');
  assert.equal(initials('  x '), 'X');
  assert.equal(initials('--- ...'), '?');
  assert.equal(initials(''), '?');
  assert.equal(initials(null), '?');
});

test('the same name always gives the same colour class, in av-0 to av-7', () => {
  const seen = new Set();
  for (const n of ['Acme', 'Birch', 'Cora', 'Delta', 'Echo', 'Fox', 'Gamma', 'Hex', 'Iris', 'Juno']) {
    assert.equal(avatarClass(n), avatarClass(`  ${n.toUpperCase()} `));
    assert.match(avatarClass(n), /^av-[0-7]$/);
    seen.add(avatarClass(n));
  }
  assert.ok(seen.size > 1);
});

test('initialsBadge escapes, has no style and no image', () => {
  const out = initialsBadge(XSS).__html;
  assert.ok(!out.includes('<script>'));
  assert.doesNotMatch(out, /style=|<img/);
  assert.match(out, /^<span class="avatar av-\d" aria-hidden="true">/);
  assert.match(initialsBadge('Acme', 'lg').__html, /avatar-lg/);
});

test('score boundaries', () => {
  const k = (s) => scoreBadge(s).__html.match(/score-(\w+)/)[1];
  assert.equal(k(2.99), 'low');
  assert.equal(k(3.0), 'mid');
  assert.equal(k(3.99), 'mid');
  assert.equal(k(4.0), 'good');
  assert.equal(k(5), 'good');
  assert.equal(k('4.6/5'), 'good');
  for (const none of [undefined, null, '', 'n/a', NaN]) assert.equal(k(none), 'none');
  // The number and the words for screen readers: "4.6 out of 5". The ticks are decoration only.
  assert.match(scoreBadge(4.6).__html, /<span class="num">4\.6<\/span><span class="ticks" aria-hidden="true">(<i class="on"><\/i>){5}<\/span><span class="sr-only"> out of 5<\/span>/);
  assert.match(scoreBadge(2.99).__html, /<span class="num">2\.9<\/span>/);
  assert.equal((scoreBadge(2.99).__html.match(/class="on"/g) || []).length, 3);
  assert.equal((scoreBadge(0).__html.match(/class="on"/g) || []).length, 0);
  assert.match(scoreBadge(null).__html, />Not scored</);
});

test('every canonical status has a dot class, unknown is st-other, text is escaped', () => {
  for (const s of STATUS_ORDER) {
    assert.equal(statusClass(s), `st-${s.toLowerCase()}`, s);
    assert.match(statusDot(s).__html, new RegExp(`class="status st-${s.toLowerCase()}"><span class="dot"></span>${s}<`));
  }
  assert.equal(statusClass('Weird'), 'st-other');
  assert.equal(statusClass(undefined), 'st-other');
  assert.ok(!statusDot(XSS).__html.includes('<script>'));
});

test('pageHeader, buttonLink and copyBlock escape their input', () => {
  const h = pageHeader({ title: XSS, sub: XSS, actions: html`<a href="/x">go</a>`, back: ['/career', XSS] }).__html;
  assert.ok(!h.includes('<script>'));
  assert.match(h, /<a href="\/x">go<\/a>/);
  assert.doesNotMatch(pageHeader({ title: 'T' }).__html, /page-sub|page-actions|back/);
  assert.equal(buttonLink('/a', 'Go').__html, '<a class="btn btn-secondary" href="/a">Go</a>');
  assert.match(buttonLink('/a', 'Go', { kind: 'primary', newTab: true }).__html, /btn-primary" href="\/a" target="_blank" rel="noopener noreferrer"/);
  assert.match(buttonLink('/a', 'Go', { kind: 'bogus' }).__html, /btn-secondary/);
  assert.ok(!buttonLink('/a" onclick="x', XSS).__html.includes('" onclick'));
  const c = copyBlock('cf-1', XSS, XSS).__html;
  assert.ok(!c.includes('<script>'));
  assert.match(c, /<pre id="cf-1" class="copy-value">/);
  assert.match(c, /<button type="button" class="btn btn-sm btn-quiet copy" data-copy="cf-1" hidden>Copy<\/button>/);
  assert.match(copyBlock('a"b c', 'L', 't').__html, /id="abc"/);
});

test('icons are plain svg and unknown names are empty', () => {
  assert.match(icon('home').__html, /^<svg class="i"[^>]*aria-hidden="true"/);
  assert.match(icon('nope').__html, /<svg[^>]*><\/svg>/);
});

test('no component output has an inline style, and the css has no outside address', () => {
  const all = [initialsBadge('A'), scoreBadge(4), statusDot('Offer'), pageHeader({ title: 'T' }), buttonLink('/', 'x'), copyBlock('i', 'l', 't')].map((x) => x.__html).join('');
  assert.doesNotMatch(all, /\sstyle=/);
  for (const f of ['style', 'base', 'components', 'career']) {
    const css = readFileSync(new URL(`../static/${f}.css`, import.meta.url), 'utf8');
    assert.doesNotMatch(css, /@import|url\((?!\/static\/mark\.svg\))|https?:|\/\/[a-z]/i, f);
    assert.ok(css.split('\n').length < 300, f);
  }
});
