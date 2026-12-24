// Paste many jobs: the apply queue. The ticked jobs go through the existing Apply for me (one-click.mjs), one at a time.
// For each: its evaluation is saved first (report and an Evaluated tracker row, like Save on the run page), then Apply for
// me starts from that row, so the job is not scored twice. A job that waits for the person (sign in, the check page)
// does not hold up the next one; only a job that is still running does. A job ticked below 4.0 was chosen "anyway", so
// its gate is passed for the person. Pause stops starting new jobs; Stop after this job also drops the rest.
// The order: highest score first; the person's words ("Quillbrook first", "only remote", "top 5 only") change it and the
// reason is kept on the list (orderNote). move() lets the person reorder the jobs that wait.
// Never submits a form: Apply for me never does.
import { applyProposal, rowOf } from './one-click-write.mjs';
import { trackedRow } from '../data/tracked-row.mjs';
import { cleanText } from './kinds/common.mjs';
import { GOOD } from './paste-run.mjs';
import { orderItems, partsOf } from '../data/paste-gaps.mjs';

const BUSY = 'Another job is already running.';

export function createPasteApply({ pasteRun, oneClick, deps }) {
  const store = pasteRun.store;
  const working = new Set();
  const oc = () => (typeof oneClick === 'function' ? oneClick() : oneClick);

  // selected: the indexes of the ticked jobs (good and below 4.0 only). words: what the person asked, for the order.
  function start(id, selected, words = '') {
    const list = store.get(id);
    if (!list) return { ok: false, error: 'This list is not known.' };
    if (list.status !== 'review') return { ok: false, error: list.status === 'reading' ? 'The list is still being read.' : 'This list is applying already.' };
    const want = new Set(selected.map(Number));
    const ch = {};
    for (const it of list.items) if (it.score === 'done' && !it.have && !it.apply) ch[it.i] = want.has(it.i) ? { selected: true, apply: { status: 'queued', jobId: '', error: '' } } : { selected: false };
    const picked = list.items.filter((it) => ch[it.i]?.apply);
    if (!picked.length) return { ok: false, error: 'Tick at least one job to apply to.' };
    const o = orderItems(picked, words || list.words || ''); // words given at Apply win over words written in the paste
    for (const i of o.dropped) ch[i] = { selected: false, apply: { status: 'skipped', jobId: '', error: 'Left out by what you asked.' } };
    if (!o.order.length) return { ok: false, error: 'What you asked leaves no job to apply to.' };
    store.update(id, { status: 'applying', paused: false, stopAfter: false, order: o.order, orderNote: o.reason }, ch);
    return { ok: true, done: tickList(id) };
  }

  // The tracker row of the saved evaluation: save it now, or find it when it was saved before.
  async function rowFor(list, it) {
    const job = { id: list.id, url: it.url, employerUrl: it.employerUrl, steps: {} };
    const ev = await applyProposal({ job, step: 'save', runId: it.scoreRun, deps });
    if (ev.status === 'done') return { n: ev.n };
    const row = rowOf(deps.dataDir, null, [it.employerUrl].filter(Boolean)) ?? trackedRow(deps.dataDir, it.employerUrl);
    if (row && /already applied/i.test(ev.message ?? '')) return { n: row.num };
    return { error: ev.message || 'The evaluation could not be saved.' };
  }

  async function startOne(list, it) {
    store.update(list.id, {}, { [it.i]: { apply: { status: 'saving' } } });
    const row = await rowFor(list, it);
    if (row.error) return store.update(list.id, {}, { [it.i]: { apply: { status: 'failed', error: cleanText(row.error, 300) } } });
    const r = oc()?.start({ url: it.employerUrl, company: it.company, title: it.title, n: row.n, queue: true }, { ai: list.ai }) ?? { ok: false, error: 'Apply for me is not available.' };
    if (r.ok === false) {
      if (r.error === BUSY || /window is still open/i.test(r.error ?? '')) return store.update(list.id, {}, { [it.i]: { apply: { status: 'queued' } } });
      return store.update(list.id, {}, { [it.i]: { apply: { status: 'failed', error: cleanText(r.error, 300) } } });
    }
    return store.update(list.id, {}, { [it.i]: { apply: { status: 'started', jobId: r.id ?? r.job?.id ?? '' } } });
  }

  const jobOf = (it) => { try { return it.apply?.jobId ? oc()?.get(it.apply.jobId) ?? null : null; } catch { return null; } };
  const anyRunning = () => { try { return (oc()?.list() ?? []).some((j) => j.status === 'running'); } catch { return true; } };

  async function tickList(id) {
    if (working.has(id)) return;
    working.add(id);
    try {
      let list = store.get(id);
      if (!list || list.status !== 'applying') return;
      for (const it of list.items) { // a job ticked below 4.0 was chosen anyway
        const j = jobOf(it);
        if (j && j.status === 'waiting' && j.gate === 'low' && it.value < GOOD && !it.apply.anyway) {
          try { oc().anyway(j.id); } catch { /* the page still offers it */ }
          list = store.update(id, {}, { [it.i]: { apply: { anyway: true } } }); // once: a second low gate is the person's own call
        }
      }
      if (list.stopAfter) {
        const ch = {};
        for (const it of list.items) if (it.apply?.status === 'queued') ch[it.i] = { apply: { status: 'skipped' } };
        if (Object.keys(ch).length) list = store.update(id, {}, ch);
      }
      const byOrder = (list.order ?? []).map((i) => list.items.find((it) => it.i === i)).filter(Boolean);
      const next = byOrder.find((it) => it.apply?.status === 'queued') ?? list.items.find((it) => it.apply?.status === 'queued');
      if (next && !list.paused && !list.stopAfter && !anyRunning()) list = await startOne(list, next);
      const open = list.items.some((it) => ['queued', 'saving'].includes(it.apply?.status) || ['running', 'waiting'].includes(jobOf(it)?.status));
      if (!open) store.update(id, { status: 'done' });
    } catch { /* the next tick tries again */ } finally { working.delete(id); }
  }

  const set = (id, patch) => {
    const list = store.get(id);
    if (!list || list.status !== 'applying') return { ok: false, error: 'This list is not applying now.' };
    store.update(id, patch);
    return { ok: true, done: tickList(id) };
  };

  // Moves a waiting job one place up (-1) or down (+1) in the apply order.
  function move(id, i, dir) {
    const list = store.get(id);
    if (!list || list.status !== 'applying') return { ok: false, error: 'This list is not applying now.' };
    const order = [...(list.order ?? [])];
    const at = order.indexOf(i);
    const to = at + (dir < 0 ? -1 : 1);
    const it = list.items.find((x) => x.i === i);
    if (at < 0 || to < 0 || to >= order.length || it?.apply?.status !== 'queued') return { ok: false, error: 'This job cannot move there.' };
    [order[at], order[to]] = [order[to], order[at]];
    store.update(id, { order, orderNote: /by hand/.test(list.orderNote ?? '') ? list.orderNote : `${list.orderNote ?? ''} You changed the order by hand.`.trim() });
    return { ok: true };
  }

  // Each job in apply order with the state of its parts (CV, cover letter, form, sign in, final Submit).
  function progress(id) {
    const list = store.get(id);
    if (!list) return null;
    const ordered = [...(list.order ?? []).map((i) => list.items.find((it) => it.i === i)).filter(Boolean), ...list.items.filter((it) => it.apply && !(list.order ?? []).includes(it.i))];
    return ordered.map((it) => ({ i: it.i, title: it.title, company: it.company, apply: it.apply, jobId: it.apply?.jobId ?? '', parts: partsOf(jobOf(it)) }));
  }

  return {
    start,
    move,
    progress,
    pause: (id) => set(id, { paused: true }),
    resume: (id) => set(id, { paused: false }),
    stopAfter: (id) => set(id, { stopAfter: true }),
    jobOf,
    tick: () => Promise.all(store.list().slice(0, 5).filter((l) => l.status === 'applying').map((l) => tickList(l.id))),
  };
}
