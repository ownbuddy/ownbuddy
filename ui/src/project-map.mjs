// Reads PROJECT-MAP.md at run time: the module table (section 3) and the roadmap (section 6).
// Pure functions on text. Never throws; a missing or odd file gives empty lists.
import { sections, tables, clean, trimChars } from './md.mjs';
import { html } from './html.mjs';

const BUILT = /\b(working|ready|done|v\d)/i;
const NOT_BUILT = /\b(planned|not|todo|later)\b/i;
const PHASE = /\bPhase\s+\d+/i;
const LEAD_IN = /\b(?:in|planned in|planned for)$/i;

// A "(...)" at the very end of a trimmed text: { at, inner } or null. Done with indexOf, not a pattern.
function trailingParen(s) {
  if (!s.endsWith(')')) return null;
  const at = s.indexOf('(', s.lastIndexOf(')', s.length - 2) + 1);
  return at >= 0 && at < s.length - 1 ? { at, inner: s.slice(at + 1, -1) } : null;
}

function parseModules(text) {
  const sec = sections(text).find((s) => s.level === 2 && /^3[.\s]/.test(clean(s.title)));
  if (!sec) return [];
  const t = tables(sec.body).find((x) => x.headers.includes('Module') && x.headers.includes('Status'));
  if (!t) return [];
  return t.rows.map((r) => {
    const name = clean(r.Module);
    const status = clean(r.Status);
    // Only the text before the first ';' says whether the module is built.
    const head = status.split(';')[0];
    const built = !NOT_BUILT.test(head) && BUILT.test(head);
    const later = [];
    let phase = null;
    for (const part of status.split(';')) {
      const m = /\bPhase\s+(\d+)/i.exec(part);
      if (!m) continue;
      if (built) {
        const before = part.slice(0, PHASE.exec(part).index).trimEnd();
        const feature = trimChars(before.replace(LEAD_IN, ''), ' \t\n,.-');
        const f = feature.toLowerCase();
        later.push({ feature: f && f !== '(' ? f : name.toLowerCase(), phase: +m[1] });
      } else if (phase === null) {
        phase = +m[1];
      }
    }
    return { key: name.toLowerCase(), name, status, built, later, phase };
  }).filter((m) => m.key);
}

function parsePhases(text) {
  const all = sections(text);
  const start = all.findIndex((s) => s.level === 2 && /^6[.\s]/.test(clean(s.title)));
  if (start < 0) return [];
  const phases = [];
  for (let i = start + 1; i < all.length && all[i].level > 2; i++) {
    const s = all[i];
    const h = /^Phase\s+(\d+)\s*:?\s*(.*)$/i.exec(clean(s.title));
    if (s.level !== 3 || !h) continue;
    let rest = h[2];
    let target = null;
    const tm = /,\s*target\s+(.+)$/i.exec(rest);
    if (tm) { target = tm[1].trim() || null; rest = rest.slice(0, tm.index); }
    const done = rest.includes('✅');
    const bare = rest.replace('✅', '').trim();
    const dm = trailingParen(bare);
    const doneDate = done && dm ? dm.inner.trim() : null;
    let title = bare;
    if (done && dm) title = bare.slice(0, dm.at).trim();
    title = trimChars(title, ' \t\n,');
    const steps = [];
    for (const t of tables(s.body)) {
      if (!t.headers.includes('Step') || !t.headers.includes('Done when')) continue;
      for (const r of t.rows) steps.push({ step: clean(r.Step), doneWhen: clean(r['Done when']), done: r['Done when'].includes('✅') });
    }
    phases.push({ n: +h[1], title, done, doneDate, target, steps });
  }
  return phases;
}

export function parseProjectMap(text) {
  try {
    return { modules: parseModules(text ?? ''), phases: parsePhases(text ?? '') };
  } catch {
    return { modules: [], phases: [] };
  }
}

function phaseWhen(map, n) {
  const p = map.phases.find((x) => x.n === n);
  return p?.target ? `target ${p.target}` : 'target date not set';
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Text pieces for a module page notice: { banner, items } or null.
export function moduleNoticeData(map, key) {
  const mod = map?.modules?.find((m) => m.key === String(key).toLowerCase());
  if (!mod) return null;
  if (!mod.built) {
    const phase = mod.phase === null ? 'phase not set' : `Phase ${mod.phase}, ${phaseWhen(map, mod.phase)}`;
    return { banner: `In progress, ready soon. ${phase}.`, items: [] };
  }
  if (mod.later.length === 0) return null;
  return {
    banner: null,
    items: mod.later.map((l) => `${cap(l.feature)}: In progress, ready soon. Phase ${l.phase}, ${phaseWhen(map, l.phase)}.`),
  };
}

// Safe HTML for the top of a module page, or null when there is nothing to say.
export function moduleNotice(map, key) {
  const d = moduleNoticeData(map, key);
  if (!d) return null;
  const lines = d.banner ? [d.banner, ...d.items] : d.items;
  return html`<div class="notice">${lines.map((l) => html`<p>${l}</p>`)}</div>`;
}
