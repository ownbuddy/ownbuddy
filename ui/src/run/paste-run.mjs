// Paste many jobs: reading the list. For each new job, one at a time: find its link at the employer's own site (the
// employer-check run, no Claude), then score it with the same evaluation as "Evaluate a job link" (the evaluate runs).
// A Claude usage limit pauses the scoring until the limit resets; the 3 second tick goes on by itself after that.
// Runs carry { bulk: <list id>, bulkItem: <index> } so their results find their job. Nothing is saved to the tracker here:
// the evaluation waits as a proposal until the person applies (paste-apply.mjs). The list is the person's to approve.
import { namesOf } from '../data/paste-names.mjs';
import { scoredRow } from '../data/scored.mjs';
import { createPasteStore } from '../data/paste-store.mjs';
import { knownJobs, alreadyHave } from '../data/paste-dedupe.mjs';
import { scoreOf, reasonsOf } from './one-click-plan.mjs';
import { cleanText } from './kinds/common.mjs';
import { reportBreakdown, gapFact } from '../data/paste-gaps.mjs';

export const GOOD = 4.0;
const SETTLED = new Set(['done', 'failed', 'cancelled', 'interrupted']);
const NOT_FOUND = 'Could not find this job on the company\'s careers page.';
const CLOSED = 'The job page says the role is closed. Nothing was sent.';
const HOUR = 3600000;

// The time a Claude usage limit resets, from the words of a failed run; null when the run did not stop on a limit.
export function usageLimitUntil(text, now = new Date()) {
  const t = String(text ?? '');
  const epoch = /usage limit reached\|(\d{10})/i.exec(t);
  if (epoch) return new Date(Number(epoch[1]) * 1000);
  if (!/(?:usage|rate|session|weekly|5-hour)\s+limit|hit your limit|limit (?:reached|exceeded)|out of (?:extra )?usage/i.test(t)) return null;
  const at = /resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(t);
  if (!at) return new Date(now.getTime() + HOUR);
  let h = Number(at[1]) % 24;
  if (at[3]) h = (h % 12) + (at[3].toLowerCase() === 'pm' ? 12 : 0);
  const d = new Date(now);
  d.setHours(h, Number(at[2] ?? 0), 0, 0);
  if (d <= now) d.setDate(d.getDate() + 1);
  return d;
}

// The group a job shows in on the Review page.
export function groupOf(it) {
  if (it.have) return 'have';
  if (it.link === 'closed' || it.score === 'closed') return 'closed';
  if (it.link === 'missing') return 'link';
  if (it.score === 'done') return it.value >= GOOD ? 'good' : 'low';
  if (it.score === 'failed') return 'failed';
  return 'reading';
}

const SCORES_AT_ONCE = 2; // the number of Claude runs in the Settings still decides how many really run together

export function createPasteRun({ stateDir, dataDir, runs, notify = () => {}, now = () => new Date(), today = () => null }) {
  const store = createPasteStore({ stateDir, now });
  const readJson = (runId, name) => { try { return JSON.parse(runs.readFile(runId, name) ?? ''); } catch { return null; } };

  // parsed: what parseJobPaste found (mode many). Returns the new list.
  function create(parsed) {
    let index = new Map();
    try { index = knownJobs(dataDir, today()); } catch { /* no tracker yet: nothing is known */ }
    const items = parsed.jobs.map((j, i) => {
      const scored = scoredRow(dataDir, j.url); // a score saved without a link cell is found through its report
      const have = alreadyHave(j, index) ?? (scored ? { where: 'tracker', status: 'Evaluated', num: scored.num, date: '' } : null);
      return { i, title: j.title, company: j.company, location: j.location, posted: j.posted, url: j.url,
        have: have ? { where: have.where, status: have.status, num: have.num, date: have.date } : null,
        employerUrl: '', link: have ? 'skipped' : 'pending', linkRun: '', score: have ? 'skipped' : 'pending', scoreRun: '', value: null, why: '', error: '', selected: false, apply: null };
    });
    // Lines that were not jobs may hold the person's own wishes ("Quillbrook first", "only remote"): kept for the apply order.
    const words = cleanText((parsed.ignored ?? []).join('. '), 300);
    const ai = runs.aiFor?.('evaluate'); // every job of this list uses the AI chosen now
    const list = store.create({ ...(ai === undefined ? {} : { ai }), items, ignored: parsed.ignored ?? [], words, extra: parsed.extra?.length ?? 0, total: parsed.total ?? items.length });
    return kick(list.id);
  }

  const start = (list, kind, params) => { const r = runs.start(kind, params, { ai: list.ai }); return r.ok ? { id: r.run.id } : { id: '', why: r.ai ? r.error : '' }; }; // why: only a refusal over the AI is shown

  // Starts what may start now and moves the list to Review when every job is read.
  function kick(id) {
    let list = store.get(id);
    if (!list || list.status !== 'reading') return list;
    const ch = {};
    if (!list.items.some((it) => it.link === 'running')) {
      const it = list.items.find((x) => x.link === 'pending');
      if (it) {
        const { id: runId } = start(list, 'employer-check', { url: it.url, company: it.company, title: it.title, bulk: id, bulkItem: String(it.i) });
        ch[it.i] = runId ? { link: 'running', linkRun: runId } : { link: 'missing', error: 'The employer check could not start.' };
      }
    }
    const paused = list.pausedUntil && new Date(list.pausedUntil) > now();
    if (!paused) {
      const room = Math.max(0, SCORES_AT_ONCE - list.items.filter((it) => it.score === 'running').length);
      for (const it of list.items.filter((x) => x.link === 'found' && x.score === 'pending').slice(0, room)) {
        const { id: runId, why } = start(list, 'evaluate', { url: it.employerUrl, bulk: id, bulkItem: String(it.i) });
        ch[it.i] = runId ? { score: 'running', scoreRun: runId } : { score: 'failed', error: why || 'The scoring could not start.' };
      }
    }
    if (Object.keys(ch).length) list = store.update(id, paused ? {} : { pausedUntil: '' }, ch);
    else if (!paused && list.pausedUntil) list = store.update(id, { pausedUntil: '' });
    const busy = list.items.some((it) => ['pending', 'running'].includes(it.link) || (it.link === 'found' && ['pending', 'running'].includes(it.score)));
    if (!busy) {
      list = store.update(id, { status: 'review' });
      if (!list.alerted) { try { notify('Your pasted job list is read. Open Job hunt to review it.', `paste-${id}`); } catch { /* an alert is a courtesy */ } list = store.update(id, { alerted: true }); }
    }
    return list;
  }

  function settleLink(list, it, run) {
    if (run.id !== it.linkRun) return null;
    const r = run.status === 'done' ? readJson(run.id, 'employer.json') : null;
    if (r?.live === 'closed') return { link: 'closed', why: CLOSED };
    if (r?.employerUrl) return { link: 'found', employerUrl: r.employerUrl };
    if (it.url && run.status === 'done' && r?.verdict === 'employer_url') return { link: 'found', employerUrl: it.url };
    return { link: 'missing', why: NOT_FOUND };
  }

  function settleScore(list, it, run) {
    const fetchStep = !run.params?.postingRun;
    if (fetchStep ? run.id !== it.scoreRun : run.params.postingRun !== it.scoreRun && run.id !== it.scoreRun) return null;
    if (fetchStep && run.status === 'done') return {}; // the scoring run was chained and comes next
    if (fetchStep && run.exitCode === 3) return { score: 'closed', why: CLOSED };
    if (run.status !== 'done') {
      const until = usageLimitUntil(`${run.error ?? ''}\n${runs.readFile(run.id, 'output.md') ?? ''}`, now());
      if (until) { store.update(list.id, { pausedUntil: until.toISOString() }); return { score: 'pending', scoreRun: '', error: '' }; }
      return { score: 'failed', scoreRun: run.id, error: cleanText(run.error || 'The scoring stopped.', 300) };
    }
    const md = runs.readFile(run.id, 'report.md') ?? '';
    const value = scoreOf(md);
    if (value === null) return { score: 'failed', scoreRun: run.id, error: cleanText(runs.get(run.id)?.output || 'The posting could not be read, so it was not scored.', 300) };
    // Below 4.0 the report's own breakdown comes along: sub-scores, why it is low, and the questions that could raise it.
    const names = namesOf(md); // a pasted link has no names of its own: the evaluation read them
    return { company: it.company || names.company || '', title: it.title || names.title || '', score: 'done', scoreRun: run.id, value, why: reasonsOf(md)[0] ?? '', breakdown: value < GOOD ? reportBreakdown(md) : null };
  }

  function onSettled(run) {
    const id = run?.params?.bulk;
    if (!id || !SETTLED.has(run.status)) return;
    const list = store.get(String(id));
    const it = list?.items.find((x) => String(x.i) === String(run.params.bulkItem));
    if (!it) return;
    const patch = run.kind === 'employer-check' ? settleLink(list, it, run) : run.kind === 'evaluate' ? settleScore(list, it, run) : null;
    if (patch && Object.keys(patch).length) store.update(list.id, {}, { [it.i]: patch });
    kick(list.id);
  }

  // A run that ended while the app was closed, or a chained run that never came: settle it now.
  function recover(list) {
    for (const it of list.items) {
      for (const [field, step] of [['linkRun', 'link'], ['scoreRun', 'score']]) {
        if (it[step] !== 'running') continue;
        const r = it[field] ? runs.get(it[field]) : null;
        if (!r) { store.update(list.id, {}, { [it.i]: { [step]: 'pending', [field]: '' } }); continue; }
        if (!SETTLED.has(r.status)) continue;
        const next = step === 'score' && r.status === 'done' && !r.params?.postingRun ? runs.list().find((x) => x.params?.postingRun === r.id) : null;
        if (step === 'score' && r.status === 'done' && !r.params?.postingRun && !next) store.update(list.id, {}, { [it.i]: { score: 'failed', error: 'The scoring could not start.' } });
        else if (!next || SETTLED.has(next.status)) onSettled(next ? runs.get(next.id) : r);
      }
    }
  }

  function tick() {
    for (const list of store.list().slice(0, 5)) if (list.status === 'reading') { recover(list); kick(list.id); }
  }

  // The person pasted the link of a job that was not found: score it now (or after the list is read).
  function setLink(id, i, url) {
    const list = store.get(id);
    const it = list?.items.find((x) => x.i === i);
    if (!list || !['reading', 'review'].includes(list.status)) return { ok: false, error: 'This list is not waiting for links now.' };
    if (!it || it.have || (!['missing', 'closed'].includes(it.link) && !['failed', 'closed'].includes(it.score))) return { ok: false, error: 'This job does not need a link.' };
    store.update(id, { status: 'reading' }, { [i]: { link: 'found', employerUrl: url, score: 'pending', scoreRun: '', error: '', why: '' } });
    return { ok: true, list: kick(id) };
  }

  // The person's answers to a job's gap questions. answers: { <question key>: { level, note } }. With save, each confirmed
  // answer is written to the profile notes (writeFacts, the memory-add write) and the job is scored again with them, and so
  // is every other job below 4.0 that asks the same thing. Only what the person confirmed is written; "No" alone is not.
  async function answerGaps(id, i, answers, { save = true, writeFacts } = {}) {
    const list = store.get(id);
    const it = list?.items.find((x) => x.i === i);
    if (!list || !['review', 'reading'].includes(list.status)) return { ok: false, error: 'This list is not in review now.' };
    if (!it || it.score !== 'done' || !it.breakdown?.questions?.length) return { ok: false, error: 'This job has no questions to answer.' };
    const asked = it.breakdown.questions.filter((q) => answers?.[q.key]?.level);
    const more = cleanText(String(answers?._more?.note ?? ''), 300);
    if (!asked.length && !more) return { ok: false, error: 'Answer at least one question.' };
    const kept = Object.fromEntries(asked.map((q) => [q.key, { level: answers[q.key].level, note: cleanText(String(answers[q.key].note ?? ''), 200) }]));
    const facts = save ? [...asked.map((q) => gapFact(q, kept[q.key])).filter(Boolean), ...(more ? [`I told Claude: ${more}`] : [])] : [];
    if (more) kept._more = { level: 'yes', note: more };
    if (facts.length) {
      const w = typeof writeFacts === 'function' ? await writeFacts(facts) : { ok: false, error: 'The profile cannot be written here.' };
      if (!w?.ok) return { ok: false, error: w?.error || 'Your answers could not be saved to your profile.' };
    }
    const ch = { [i]: { answers: { ...(it.answers ?? {}), ...kept } } };
    if (facts.length) {
      const keys = new Set(Object.keys(kept));
      for (const x of list.items) {
        const same = x.i === i || (x.score === 'done' && x.value < GOOD && !x.apply && x.breakdown?.questions?.some((q) => keys.has(q.key)));
        if (same) ch[x.i] = { ...(ch[x.i] ?? {}), score: 'pending', scoreRun: '', prev: x.value, error: '' };
      }
    }
    store.update(id, facts.length ? { status: 'reading' } : {}, ch);
    return { ok: true, saved: facts.length, rescoring: facts.length ? Object.values(ch).filter((c) => c.score === 'pending').length : 0, list: kick(id) };
  }

  return { create, kick, onSettled, tick, setLink, answerGaps, get: (id) => store.get(id), list: () => store.list(), store };
}
