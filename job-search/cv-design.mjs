#!/usr/bin/env node
// cv-design.mjs: the CV design, from the command line. One JSON answer on stdout.
//
//   node cv-design.mjs status
//   node cv-design.mjs build [--in <payload.json>] [--design <name>]     (payload on stdin without --in)
//   node cv-design.mjs preview [--in <input.json>]                       (input on stdin without --in)
//
// status   -> { ok: true, usable, design: {name, displayName, layer, noPlaceFor} | null, problem: {code, ...} | null,
//               problems: [...], designs: [{name, displayName, layer, own, usable, problem, noPlaceFor, hash}],
//               look: {colour, textSize, spacing, pageFormat, showPhoto, ignored, also},
//               paper: {setting: 'a4'|'letter'|'auto'|null, follows: 'country'|null, note},
//               browser: {present, source}, settingsHash: sha256 of config/profile.yml | null,
//               chosen: the cv.template text | null, hasPhoto: candidate.photo is set, designs[].hash: designHash of design-measure.mjs }
//            Always exit 0. A broken choice is `problem`, never a fallback. Starts no browser.
// build    -> { ok: true, html, design: {name, displayName, layer}, paper: {format, width, source: payload|profile|country|default, country},
//               warnings: [...], noPlaceFor: [keys], counts } | { ok: false, code, message, ... }
//            Runs the real build-cv-html.mjs with the chosen design. A page size that is not chosen follows the
//            country of the payload (like `auto`), ending at Letter when it is not known.
// preview  -> input { design, look?: {colour, textSize, spacing, pageFormat, showPhoto}, sample?: 'en'|'zh' }
//             { ok: true, cached, key, design, paper, pages, picture: <png path>, pdf: <pdf path> } | { ok: false, code, message }
//            Reads and writes nothing of the person's data except its cache.
// Error codes: bad-input, unknown-word, no-browser, build-failed, render-failed, payload-invalid, and the
// design codes profile-unreadable, unknown-name, not-text, file-unreadable, missing-part, missing-section-file,
// loads-from-internet, has-script, has-embed, too-big, bad-name, two-files-one-name.
// Exit 0 for ok, 1 for ok: false, 2 for a wrong command line.

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from './lib/is-main-module.mjs';
import { getProfilePath } from './path-resolver.mjs';
import { loadYaml } from './lib/yaml-document.mjs';
import { lookFrom } from './lib/cv-look.mjs';
import { PAGE_WIDTHS, normalizePageFormat, pageFormatForCountry, DEFAULT_PAGE_FORMAT } from './lib/page-format.mjs';
import { listDesigns, resolveDesign, noPlaceFor, noPlaceSentence, SECTION_SLOTS } from './lib/cv-design.mjs';
import { browserStatus, preview } from './lib/cv-design-preview.mjs';
import { designHash } from './design-measure.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const USAGE = 'Usage: node cv-design.mjs <status|build|preview> [--in <file>] [--design <name>]';
const HELP = `${USAGE}

  status    show the chosen design, the look and the paper (starts no browser)
  build     build the CV page for a design from a CV payload (JSON on stdin or --in)
  preview   draw a picture of a design with chosen look changes (JSON on stdin or --in)

Options:
  --in <file>       read the JSON from a file instead of stdin
  --design <name>   (build) use this design instead of the chosen one
  --help, -h        print this and exit

The answer is one JSON line on stdout. Exit 0 = ok, 1 = not ok, 2 = wrong command line.`;
const MAX_INPUT = 2 * 1024 * 1024;
const NOT_CHOSEN = 'Not chosen yet. The country of the job decides. If it is not known, Letter is used.';

const readText = (path) => {
  try { return readFileSync(path, 'utf-8'); } catch { return null; }
};

export function status({ profilePath = getProfilePath() } = {}) {
  const text = readText(profilePath);
  let profile = {};
  try { profile = (text !== null && loadYaml(text)) || {}; } catch { profile = {}; }
  const look = lookFrom(profile);
  const resolved = resolveDesign({ profilePath });
  const { designs, problems } = listDesigns();
  const browser = browserStatus();
  return {
    ok: true,
    usable: !resolved.problem,
    design: resolved.problem ? null : { name: resolved.name, displayName: resolved.displayName, layer: resolved.layer, noPlaceFor: resolved.noPlaceFor },
    problem: resolved.problem ?? null,
    problems,
    designs: designs.map((d) => ({
      name: d.name, displayName: d.displayName, layer: d.layer, own: d.layer === 'user',
      usable: !d.problem, problem: d.problem, noPlaceFor: d.noPlaceFor, hash: d.path ? designHash(d.path) : null,
    })),
    look,
    paper: { setting: look.pageFormat, follows: look.pageFormat === null || look.pageFormat === 'auto' ? 'country' : null, note: look.pageFormat === null ? NOT_CHOSEN : null },
    browser: { present: browser.present, source: browser.source },
    chosen: typeof profile?.cv?.template === 'string' && profile.cv.template.trim() ? profile.cv.template.trim() : null,
    hasPhoto: typeof profile?.candidate?.photo === 'string' && profile.candidate.photo.trim() !== '',
    settingsHash: text === null ? null : createHash('sha256').update(text, 'utf8').digest('hex'),
  };
}

// The sheet and where it came from. A size the person saved always wins: Claude writes the payload, and its guess
// must not undo a choice. Automatic follows the country. Nothing chosen: the payload, then the country, then Letter.
function paperFor(payload, profilePath) {
  const country = typeof payload.country === 'string' ? payload.country : null;
  const look = lookFrom((() => { try { return loadYaml(readText(profilePath) ?? '') || {}; } catch { return {}; } })());
  if (look.pageFormat === 'a4' || look.pageFormat === 'letter') return { format: look.pageFormat, source: 'profile', country };
  const own = normalizePageFormat(payload.page_format);
  const byCountry = pageFormatForCountry(country);
  if (own && !(look.pageFormat === 'auto' && byCountry)) return { format: own, source: 'payload', country };
  return { format: byCountry ?? DEFAULT_PAGE_FORMAT, source: byCountry ? 'country' : 'default', country };
}

export function build(payload, { design, profilePath = getProfilePath() } = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, code: 'bad-input', message: 'The CV content must be one JSON object.' };
  const resolved = resolveDesign({ profilePath, ...(design ? { name: design } : {}) });
  if (resolved.problem) {
    return { ok: false, code: resolved.problem.code, message: (resolved.problem.detail && resolved.problem.detail[0]) || 'The chosen design cannot be used.', problem: resolved.problem };
  }
  const paper = paperFor(payload, profilePath);
  const body = { ...payload, page_format: paper.format }; // the builder gets the decision, not the parts of it
  const dir = mkdtempSync(join(tmpdir(), 'cv-design-build-'));
  try {
    const input = join(dir, 'payload.json');
    const output = join(dir, 'cv.html');
    writeFileSync(input, JSON.stringify(body), 'utf-8');
    const r = spawnSync(process.execPath, [join(ROOT, 'build-cv-html.mjs'), input, output, resolved.path], { encoding: 'utf-8', timeout: 25_000, cwd: ROOT });
    if (r.status !== 0 || !existsSync(output)) {
      const detail = parseReport(r.stderr);
      const errors = detail?.errors;
      return {
        ok: false,
        code: errors ? 'payload-invalid' : 'build-failed',
        message: errors ? `The CV content is not valid: ${errors[0]}` : (firstLine(r.stderr) || 'The CV could not be built.'),
        ...(errors ? { errors } : {}),
      };
    }
    const report = parseReport(r.stdout) ?? {};
    const missing = noPlaceFor(readFileSync(resolved.path, 'utf-8')).filter((k) => populated(payload[k]) && SECTION_SLOTS[k]);
    const sentence = noPlaceSentence(missing);
    // The builder says the same in technical words; keep only its other warnings.
    const others = (report.warnings ?? []).filter((w) => !/ has no \w+ section /.test(w));
    return {
      ok: true,
      html: readFileSync(output, 'utf-8'),
      design: { name: resolved.name, displayName: resolved.displayName, layer: resolved.layer },
      paper: { format: paper.format, width: PAGE_WIDTHS[paper.format], source: paper.source, country: paper.country },
      warnings: [...(sentence ? [sentence] : []), ...others],
      noPlaceFor: missing,
      counts: report.counts ?? {},
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const populated = (v) => (Array.isArray(v) ? v.length > 0 : typeof v === 'string' ? v.trim() !== '' : Boolean(v));
function firstLine(text) { return String(text || '').split('\n').map((l) => l.trim()).find(Boolean) || ''; }
function parseReport(text) {
  const t = String(text || '');
  const start = t.indexOf('{\n');
  if (start < 0) return null;
  try { return JSON.parse(t.slice(start)); } catch { return null; }
}

function readInput(args) {
  const i = args.indexOf('--in');
  let text;
  try {
    text = i >= 0 ? readFileSync(args[i + 1] ?? '', 'utf-8') : readFileSync(0, 'utf-8');
  } catch {
    return { error: 'The input could not be read.' };
  }
  if (text.length > MAX_INPUT) return { error: 'The input is too big.' };
  try { return { value: JSON.parse(text) }; } catch { return { error: 'The input is not valid JSON.' }; }
}

// `preview` runs the real work in a child, in its own process group, with a temporary folder that this
// process owns. The library draws with blocking calls, which cannot answer a signal, so this outer process
// does: on SIGTERM or SIGINT it stops the child group (the renderer too) and removes the folder.
function previewGuarded(value) {
  const folder = mkdtempSync(join(tmpdir(), 'cv-design-run-'));
  const inFile = join(folder, 'input.json');
  writeFileSync(inFile, JSON.stringify(value));
  return new Promise((resolveCode) => {
    let finished = false;
    const child = spawn(process.execPath, [join(ROOT, 'cv-design.mjs'), 'preview', '--in', inFile], {
      env: { ...process.env, TMPDIR: folder, TEMP: folder, TMP: folder, CV_DESIGN_INNER: '1' },
      stdio: ['ignore', 'inherit', 'inherit'], detached: true,
    });
    const stopGroup = (signal) => { try { process.kill(-child.pid, signal); } catch { /* already gone */ } };
    const done = (code) => {
      if (finished) return;
      finished = true;
      process.off('SIGTERM', onSignal);
      process.off('SIGINT', onSignal);
      rmSync(folder, { recursive: true, force: true });
      resolveCode(code);
    };
    let stopped = null;
    const onSignal = (signal) => {
      stopped = signal === 'SIGINT' ? 130 : 143;
      stopGroup('SIGTERM');
      setTimeout(() => { stopGroup('SIGKILL'); done(stopped); }, 3000).unref();
    };
    process.on('SIGTERM', onSignal);
    process.on('SIGINT', onSignal);
    child.on('error', () => { process.stdout.write(`${JSON.stringify({ ok: false, code: 'render-failed', message: 'The picture could not be started.' })}\n`); done(1); });
    child.on('exit', (code) => { stopGroup('SIGKILL'); done(stopped ?? code ?? 1); });
  });
}

export async function main(argv = process.argv.slice(2)) {
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(`${HELP}\n`);
    return 0;
  }
  const [cmd, ...rest] = argv;
  const out = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
  if (cmd === 'status') {
    out(status());
    return 0;
  }
  if (cmd === 'build') {
    const input = readInput(rest);
    if (input.error) { out({ ok: false, code: 'bad-input', message: input.error }); return 1; }
    const di = rest.indexOf('--design');
    const answer = build(input.value, { design: di >= 0 ? rest[di + 1] : undefined });
    out(answer);
    return answer.ok ? 0 : 1;
  }
  if (cmd === 'preview') {
    const input = readInput(rest);
    if (input.error) { out({ ok: false, code: 'bad-input', message: input.error }); return 1; }
    if (!input.value || typeof input.value !== 'object' || Array.isArray(input.value)) { out({ ok: false, code: 'bad-input', message: 'The input must be one JSON object.' }); return 1; }
    if (!process.env.CV_DESIGN_INNER) return previewGuarded(input.value);
    const answer = preview(input.value);
    out(answer);
    return answer.ok ? 0 : 1;
  }
  process.stderr.write(`${USAGE}\n`);
  return 2;
}

if (isMainModule(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }, (err) => {
    process.stdout.write(JSON.stringify({ ok: false, code: 'build-failed', message: String(err?.message || err) }) + '\n');
    process.exitCode = 1;
  });
}
