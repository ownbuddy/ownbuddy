// Layout check for a person or QA: opens every page of a RUNNING Ownbuddy at several widths and lists text that is cut
// off, overlaps, is squeezed, is too small or runs off the page, also inside charts. It prints element names and sizes,
// never the text of a page. Use a copy with long, real-like content: short sample names hide these faults.
//   node scripts/checks/layout.mjs http://localhost:3131 result.txt [390,820,1440]
// A follow-ups pop-up overlaps on purpose, and a wide table in a frame may scroll.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const { chromium } = createRequire(new URL('../../job-search/package.json', import.meta.url))('playwright');
const base = process.argv[2], out = process.argv[3];
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(base ?? '') || !out) { console.error('Use: node scripts/checks/layout.mjs http://localhost:<port> <result file> [widths]'); process.exit(1); }
const b = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
const pat = (u) => u.replace(/\/\d+(?=\/|$)/g, '/N').replace(/[0-9a-f-]{12,}/g, 'ID').replace(/(=)[^&]*/g, (m, e) => /tab|view/.test(u) ? m : '=x').replace(/(\/(?:notes|letters|learn|documents|design|study|people|expenses)\/)[^/?]+/g, '$1NAME');
const seen = new Map(), queue = ['/', '/career', '/career/applications', '/career/applications?select=1', '/career/scan', '/career/cv', '/career/analytics', '/settings', '/getting-ready', '/report', '/learn', '/notes', '/letters', '/expenses', '/people', '/reminders', '/career/runs', '/career/apply-helper', '/career/one-click', '/career/assistant', '/career/skills', '/career/documents'];
const pages = [];
const p0 = await b.newPage();
while (queue.length && pages.length < 330) {
  const u = queue.shift(); const k = pat(u); if ((seen.get(k) ?? 0) >= 2 || pages.includes(u)) continue; seen.set(k, (seen.get(k) ?? 0) + 1);
  const r = await p0.goto(base + u, { waitUntil: 'domcontentloaded' }).catch(() => null);
  if (!r || !(r.headers()['content-type'] ?? '').includes('html')) continue;
  pages.push(u); if (r.status() >= 400) console.log('STATUS', r.status(), k);
  for (const h of await p0.$$eval('a[href^="/"]', (a) => a.map((x) => x.getAttribute('href').split('#')[0]))) if (h && !/download|\.csv|\.pdf|\/file/.test(h)) queue.push(h);
}
console.log('pages', pages.length);
const check = () => {
  const R = []; const vw = document.documentElement.clientWidth;
  const id = (e) => { const c = (x) => x.tagName.toLowerCase() + [...x.classList].slice(0, 2).map((n) => '.' + n).join(''); return (e.parentElement ? c(e.parentElement) + ' > ' : '') + c(e); };
  const add = (kind, e, d) => R.push([kind, id(e), d]);
  if (document.documentElement.scrollWidth > vw + 1) add('PAGE-SCROLL', document.body, document.documentElement.scrollWidth - vw);
  for (const d of document.querySelectorAll('details:not([class*=popover]):not(.ci-acts details)')) d.open = true;
  const vis = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05 && !e.closest('.sr-only,[hidden]'); };
  const leaf = [];
  for (const e of document.body.querySelectorAll('*')) {
    if (!vis(e)) continue; const s = getComputedStyle(e), svg = e.ownerSVGElement;
    const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
    if (svg) { if (e.tagName === 'text') { const r = e.getBoundingClientRect(), o = svg.getBoundingClientRect(); const scale = o.width / (svg.viewBox.baseVal.width || o.width);
      if (r.left < o.left - 1 || r.right > o.right + 1) add('CHART-CUT', e, Math.round(Math.max(o.left - r.left, r.right - o.right)));
      if (parseFloat(s.fontSize) * scale < 10) add('TINY', e, (parseFloat(s.fontSize) * scale).toFixed(1)); leaf.push(e); } continue; }
    if (own && parseFloat(s.fontSize) > 0 && parseFloat(s.fontSize) < 11) add('TINY', e, s.fontSize);
    const field = /^(INPUT|TEXTAREA|SELECT|PRE|CODE)$/.test(e.tagName);
    if (!field && e.scrollWidth > e.clientWidth + 2 && e.clientWidth > 0 && /hidden|clip/.test(s.overflowX)) add(s.textOverflow === 'ellipsis' ? 'ELLIPSIS' : 'CUT', e, e.scrollWidth - e.clientWidth);
    if (!field && /auto|scroll/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 2) add('SIDE-SCROLL', e, e.scrollWidth - e.clientWidth);
    if (!field && /hidden|clip/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 4 && own) add('CUT-HEIGHT', e, e.scrollHeight - e.clientHeight);
    if (own && !field) { const g = document.createRange(); g.selectNodeContents(e); const r = g.getBoundingClientRect();
      const box = e.closest('button,.btn,.tag,.card,.rp-sheet,li,td,th') ?? e; const q = box.getBoundingClientRect();
      if (r.right > q.right + 2 || r.left < q.left - 2) if (!e.closest('.table-wrap,pre')) add('SPILL', e, Math.round(Math.max(r.right - q.right, q.left - r.left)));
      if (r.right > vw + 1 && !e.closest('.table-wrap,pre,[class*=scroll]')) add('OFF-PAGE', e, Math.round(r.right - vw));
      const lh = parseFloat(s.lineHeight) || 20; if (r.width < 45 && r.height > lh * 3.5 && e.textContent.trim().length > 12) add('SQUEEZED', e, Math.round(r.width) + 'px, lines ' + Math.round(r.height / lh));
      if (getComputedStyle(e).position !== 'fixed' && !e.closest('nav,header,[class*=bar],dialog,[class*=drawer]')) leaf.push(e); }
  }
  const rs = leaf.slice(0, 1500).map((e) => { const g = document.createRange(); g.selectNodeContents(e); return [e, [...g.getClientRects()].filter((r) => r.width > 1)]; });
  outer: for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < Math.min(rs.length, i + 25); j++) { if (rs[i][0].contains(rs[j][0]) || rs[j][0].contains(rs[i][0])) continue;
    for (const a of rs[i][1]) for (const c of rs[j][1]) { const x = Math.min(a.right, c.right) - Math.max(a.left, c.left), y = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top); if (x > 3 && y > 5) { add('OVERLAP', rs[i][0], id(rs[j][0]) + ' ' + Math.round(x) + 'x' + Math.round(y)); continue outer; } } }
  return R;
};
const found = new Map();
const jobs = (process.argv[4] ?? '390,820,1180,1440').split(',').map(Number).flatMap((w) => pages.map((u) => [w, u]));
await Promise.all([0, 1, 2, 3, 4, 5, 6, 7].map(async () => { const p = await b.newPage(); let j;
  while ((j = jobs.shift())) { const [w, u] = j; await p.setViewportSize({ width: w, height: 900 }); await p.goto(base + u, { waitUntil: 'load' }).catch(() => {});
    for (const [kind, sel, d] of await p.evaluate(check).catch((e) => [['ERROR', String(e.message).slice(0, 80), '']])) { const k = `${kind} ${w} ${sel}`; const f = found.get(k) ?? { n: 0, d, at: u }; f.n++; found.set(k, f); } } }));
await b.close();
const L = [...found].map(([k, f]) => `${k} | ${f.d} | x${f.n} | ${f.at}`).sort();
writeFileSync(out, L.join('\n')); console.log('findings', L.length);
const c = {}; for (const l of L) { const [a, w] = l.split(' '); c[`${a} ${w}`] = (c[`${a} ${w}`] ?? 0) + 1; } console.log(JSON.stringify(c));
