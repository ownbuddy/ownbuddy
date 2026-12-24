// Pure helpers of a pasted list. Text in, plain data out; nothing is read from or written to disk here.
//   reportBreakdown(md): for a job below 4.0, the parts of its evaluation report the person needs to raise it:
//     sub-scores (the report's Score Evidence rows), why it is low (hard stops and soft gaps), and one question per gap
//     (the requirement, how much the posting stresses it, its words, and any adjacent evidence the report found).
//   gapFact(question, answer): the one line saved to the profile for a confirmed answer, or '' for none.
//   orderItems(items, words): the apply order (score, highest first) and what the person's words changed, with the reason.
//   partsOf(job): what an Apply for me job has ready (CV, cover letter, form, sign in, final Submit).
const plain = (s, n = 300) => String(s ?? '').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
export const gapKey = (s) => plain(s, 200).toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}+#.]+/gu, ' ').trim();

function section(md, title) {
  const re = new RegExp(`^#{2,3}\\s+${title}.*$`, 'im');
  const m = re.exec(md);
  if (!m) return '';
  const rest = md.slice(m.index + m[0].length);
  const end = /^#{2,3}\s+/m.exec(rest);
  return end ? rest.slice(0, end.index) : rest;
}
const rows = (text) => text.split('\n').filter((l) => /^\|/.test(l.trim()) && !/^\|\s*-/.test(l.trim())).map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => plain(c)));
function yamlList(md, key) {
  const m = new RegExp(`^${key}:\\s*\\n((?:\\s+-\\s.*\\n?)+)`, 'm').exec(md);
  return m ? m[1].split('\n').map((l) => l.replace(/^\s+-\s*/, '').replace(/^"|"$/g, '').trim()).filter(Boolean).map((l) => plain(l, 200)) : [];
}
const DIMS = { 'cv match': 'Skills', 'north star alignment': 'Seniority and role', compensation: 'Pay', 'cultural signals': 'Location and working model', 'red flags': 'Red flags' };

export function reportBreakdown(md) {
  const text = String(md ?? '');
  const dims = rows(section(text, 'Score Evidence')).slice(1)
    .filter((r) => r[0] && !/global/i.test(r[0]))
    .map((r) => { const name = r[0].toLowerCase(); const k = Object.keys(DIMS).find((d) => name.startsWith(d)); return { name: k ? DIMS[k] : plain(r[0], 60), score: plain(r[1], 30), status: plain(r[2], 20), note: plain(r[3], 200) }; })
    .slice(0, 6);
  const why = [...yamlList(text, 'hard_stops'), ...yamlList(text, 'soft_gaps')].slice(0, 6);
  const table = rows(section(text, 'B\\) Match with CV')).slice(1);
  const words = (t) => new Set(gapKey(t).split(' ').filter((x) => x.length > 2 && !['and', 'the', 'with', 'for'].includes(x)));
  const near = (a, b) => { const x = words(a); const y = words(b); let n = 0; for (const t of x) if (y.has(t)) n++; return x.size ? n / x.size : 0; };
  const signal = (req) => table.map((r) => [near(req, r[0]), r]).filter(([v]) => v >= 0.5).sort((a, b) => b[0] - a[0])[0]?.[1]?.[3] ?? '';
  const questions = [];
  const gaps = section(text, 'Gaps');
  for (const m of gaps.matchAll(/^\*\*\d+\.\s+(.+?)(?:\s+\(([^)]*)\))?(?::)?\*\*:?[ \t]*(.*)$/gm)) {
    const requirement = plain(m[1], 160);
    const after = gaps.slice(m.index + m[0].length);
    const block = after.slice(0, (/^\*\*\d+\./m.exec(after)?.index) ?? after.length);
    const evidence = /adjacent evidence:\s*(.+)/i.exec(block)?.[1] ?? '';
    const imp = plain(m[2], 60).replace(/,?\s*[⚠️✅➖⛔❌]+.*$/u, '').trim();
    questions.push({ key: gapKey(requirement), requirement, importance: imp, signal: signal(requirement), evidence: plain(evidence || m[3], 300) });
    if (questions.length >= 6) break;
  }
  return { dims, why, questions };
}

export const LEVELS = Object.freeze({ yes: 'I know it', little: 'A little', no: 'No' });
// answer: { level: yes|little|no, note }. "No" with nothing more is not saved: it adds nothing true to the profile.
export function gapFact(q, answer) {
  const level = Object.hasOwn(LEVELS, answer?.level) ? answer.level : '';
  const note = plain(answer?.note, 200);
  if (!level || (level === 'no' && !note)) return '';
  const said = { yes: 'I have worked with it', little: 'I know it a little', no: 'I have not used it' }[level];
  // Only a short skill name is kept from the posting's wording, never a whole sentence a posting could aim at Claude.
  const skill = plain(q.requirement, 200).replace(/[^\p{L}\p{N} +#./&-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
  if (!skill) return '';
  return plain(`Skill I told Claude: ${skill}: ${said}${note ? `. ${note}` : ''}.`, 300);
}

// The apply order: by score, highest first, then the person's words, which win. Returns { order: [i...], dropped: [i...], reason }.
// Understood words: "<company> first", "only remote", "top <n> only" / "only the top <n>". Anything else is left for the person.
export function orderItems(items, words = '') {
  let order = [...items].sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || a.i - b.i);
  const dropped = [];
  const reasons = [];
  const w = String(words ?? '').toLowerCase();
  if (/\bonly remote\b|\bremote only\b/.test(w)) {
    const keep = order.filter((it) => /remote/i.test(it.location ?? ''));
    dropped.push(...order.filter((it) => !keep.includes(it)).map((it) => it.i));
    order = keep;
    reasons.push('only remote jobs, as you asked');
  }
  for (const it of [...order].reverse()) {
    const c = String(it.company ?? '').toLowerCase();
    if (c && new RegExp(`\\b${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b[^.,;]{0,12}\\bfirst\\b`).test(w)) {
      order = [it, ...order.filter((x) => x !== it)];
      reasons.push(`${it.company} first, as you asked`);
    }
  }
  const top = /\btop\s+(\d{1,2})\b/.exec(w);
  if (top && Number(top[1]) > 0 && Number(top[1]) < order.length) {
    dropped.push(...order.slice(Number(top[1])).map((it) => it.i));
    order = order.slice(0, Number(top[1]));
    reasons.push(`only the top ${top[1]}, as you asked`);
  }
  return { order: order.map((it) => it.i), dropped, reason: reasons.length ? `Highest score first; ${reasons.join('; ')}.` : 'Highest score first.' };
}

const host = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
// What one Apply for me job has ready. job: the one click job file (or null).
export function partsOf(job) {
  if (!job) return null;
  const st = (k) => job.steps?.[k]?.status ?? 'pending';
  return {
    cv: st('cvSave') === 'done' ? 'ready' : ['cv', 'cvSave'].some((k) => st(k) === 'running') ? 'working' : st('cvSave') === 'stopped' || st('cv') === 'stopped' ? 'stopped' : 'pending',
    n: Number.isInteger(Number(job.n)) && Number(job.n) > 0 ? Number(job.n) : null,
    cvName: job.check?.cvName ?? '',
    cover: st('cover') === 'skipped' ? 'skipped' : st('coverSave') === 'done' ? 'ready' : ['cover', 'coverSave'].some((k) => st(k) === 'running') ? 'working' : 'pending',
    coverName: job.check?.coverName ?? '',
    check: job.status === 'waiting' && job.ask === 'check',
    signIn: job.status === 'waiting' && job.ask === 'login' ? host(job.formUrl || job.employerUrl || job.url) : '',
    form: job.status === 'filled' || job.status === 'done' ? 'filled' : st('fill') === 'running' ? 'filling' : 'pending',
    submit: job.status === 'filled',
    status: job.status,
    stopped: job.status === 'stopped' ? plain(job.reasonText, 200) : '',
  };
}
