// Reads the facts the Getting ready checklist needs and builds it. Reads only: no run is ever started here.
// The setup check (doctor) is cached 60 seconds by createSetupReads; the answers (ui-read profile --name apply) are read fresh,
// so an item turns done right after its save. A read that fails is an empty answer, never an error.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { careerFile } from '../files.mjs';
import { readScript } from '../run/read-cache.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';
import { resolveClaude } from '../run/claude.mjs';
import { createSetupReads, summarizeDoctor } from './setup.mjs';
import { readGettingReady } from './getting-ready-state.mjs';
import { buildChecklist } from './getting-ready.mjs';
import { sampleProfile } from './score-ready.mjs';
import { chosenAis } from './codex-state.mjs';

async function readJson(ctx, run, key, args) {
  try {
    const r = await run({ jobSearchDir: jobSearchDirOf(ctx.rootDir), dataDir: ctx.dataDir, key, args });
    const t = r.stdout || '';
    const j = JSON.parse(t.slice(Math.max(0, t.indexOf('{'))));
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null;
  } catch { return null; }
}

// A rule is any line that is not empty, not a heading and not inside a comment.
export function hasOwnRule(text) {
  const t = String(text ?? '').replace(/<!--[\s\S]*?-->/g, '');
  return t.split('\n').some((l) => l.trim() !== '' && !/^\s*#/.test(l));
}

export async function readFacts(ctx, { run = readScript } = {}) {
  const stateDir = join(ctx.dataDir, 'ui-state');
  const [doctorRead, applyRead, rulesRead] = await Promise.all([
    createSetupReads({ rootDir: ctx.rootDir, dataDir: ctx.dataDir }, { run }).doctor().catch(() => ({ ok: false })),
    readJson(ctx, run, 'uiRead', ['profile', '--name', 'apply', '--json']),
    readJson(ctx, run, 'uiRead', ['rules', '--json']),
  ]);
  let paper = null; // the optional paper size item: only when the design settings can be read and a look can be saved
  try {
    const d = ctx.designs ? await ctx.designs.read() : null;
    if (d?.ok && d.settingsHash && !d.settingsUnreadable && d.browser) paper = { setting: d.look?.pageFormat ?? null, hash: d.settingsHash };
  } catch { paper = null; }
  const cv = careerFile(ctx.dataDir, 'cv.md');
  return {
    platform: ctx.claudeFind?.platform ?? process.platform, // tests set it
    claudeFound: Boolean(resolveClaude({ stateDir, ...(ctx.claudeFind ?? {}) }).path),
    claudeState: readGettingReady(stateDir).claude,
    packagesInstalled: existsSync(join(jobSearchDirOf(ctx.rootDir), 'node_modules')),
    cvExists: typeof cv === 'string' && cv.trim() !== '',
    doctor: doctorRead.ok ? summarizeDoctor(doctorRead.data) : null,
    sampleProfile: sampleProfile(ctx.dataDir),
    apply: applyRead?.apply ?? null,
    example: Array.isArray(applyRead?.example) ? applyRead.example : [],
    portalsExists: typeof careerFile(ctx.dataDir, 'portals.yml') === 'string',
    rulesExist: hasOwnRule(rulesRead?.text),
    paper,
  };
}

// The checklist for a page. careerOn comes from the modules switch.
export async function loadChecklist(ctx) {
  const facts = await (ctx.readFacts ?? readFacts)(ctx);
  const careerOn = (ctx.modules ?? {}).career !== false;
  return { facts, list: buildChecklist({ ...facts, careerOn, claudeNeeded: chosenAis(ctx.dataDir, ctx.modules ?? {}).includes('claude') }) };
}
