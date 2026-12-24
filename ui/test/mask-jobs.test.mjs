// "Hide private details" in Job hunt: no company, role, or line of the CV may be readable on any page, in both looks.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createState } from '../src/state.mjs';
import { writeFiles } from './helpers.mjs';
import { WORLDS, runWorld, cleanupWorlds } from './reach-world.mjs';
import { hideHeadings } from '../src/safe-headings.mjs';
import { readable } from './readable.mjs';

after(cleanupWorlds);
const THEIRS = /Delta Example|Pinewood|Cobalt|Examplia|Vireo|Kestrel|Brightloom|Harbor|Lumen|Quillbrook|Nordlicht|Orbit Works|Acme Example|Zoë|Freshco|Backend Engineer|Platform Engineer|Example Person|Example Labs|person@example|(?:login|same|low|stopped|check|filled)-co\b|Pasteco|Busyco|Backend Developer|Fabrikam|Müller|Contoso|Tailspin|Data Engineer|Site Engineer|Old Engineer|Lena|asked for news|Made-up (?:prep|notes|role)|Kafka|Postgres|Node\.js|payments service|Zz\w+/;
// The tracker world with a fuller report (a kind of role, a table, a closed part with a preview) and a change that names a company.
WORLDS.hide = (dataDir) => {
  const w = WORLDS.tracker(dataDir);
  writeFiles(dataDir, { 'career/reports/005-example-2026-01-02.md': '# Evaluation: Acme Example - Backend Engineer\n\n**Score:** 4.2/5\n**URL:** https://example.com/jobs/5\n**Archetype:** Zzkind Engineer\n\n## Role summary\n\n| Zzhead | Zzvalue |\n|---|---|\n| Zzcell | https://zzaddress.example |\n\n## Zzpart\n\nZzpreview text of a closed part.\n\n## Keywords\n\nKafka, Zzkeyword\n' });
  createState(join(dataDir, 'ui-state')).appendLog({ action: 'status', ok: true, back: '/career/applications/5', sentence: 'Set application 5, Acme Example, from Applied to Assessment.', summary: 'Changed.', tech: ['Zztech Acme Example'], args: { num: 5 }, change: { num: 5, to: 'Assessment' } });
  return w;
};

for (const look of ['route', 'classic']) {
  test(`${look}: with private details hidden, no company, role or CV line is readable in Job hunt`, { timeout: 420000 }, async () => {
    const pages = [];
    for (const world of ['hide', 'oneclick', 'paste', 'runs']) pages.push(...(await runWorld(world, look)).pages);
    const leaks = [];
    let seen = 0;
    for (const [url, page] of pages) {
      const body = page.body.replaceAll('Say "Quillbrook first"', ''); // the app's own example
      if (!url.startsWith('/career') || !/class="page[^"]* private-page\b/.test(body)) { if (url.startsWith('/career') && body.includes('id="main"')) leaks.push(`${url}: not a private page`); continue; }
      if (THEIRS.test(body)) seen += 1;
      const at = body.search(/<main\b/);
      const around = `${body.slice(body.indexOf('<body'), at)}${body.slice(body.indexOf('</main>'))}`.replace(/<[^>]*>/g, ' ');
      for (const line of [...readable(body).split('\n'), around]) if (THEIRS.test(line)) leaks.push(`${url}: ${line.replace(/\s+/g, ' ').slice(0, 160)}`);
    }
    assert.ok(seen > 50, `only ${seen} pages held the made-up names`);
    assert.deepEqual([...new Set(leaks.map((l) => l.replace(/\/\d+/g, '/N')))].slice(0, 60), []);
  });
}

test('the app’s own Job hunt headings stay readable, a company does not', () => {
  const page = '<h1>My CV</h1><h2>Skill gaps</h2><h2>Your move <span>8</span></h2><h2>2 The form</h2>';
  assert.equal(hideHeadings(page), page);
  assert.match(hideHeadings('<h1>Acme Example</h1>'), /class="private"/);
});
