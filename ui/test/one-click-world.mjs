// Shared test world for the one click apply engine fixes (not a test file): a fake runs manager, a temp data folder
// with one Evaluated tracker row (214, report 219) and helpers to seed a job at the check step. Made-up data only.
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOneClick } from '../src/run/one-click.mjs';
import { createOneClickStore } from '../src/data/one-click-store.mjs';

const HEAD = '# Applications\n\n| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|-----|------|-------|--------|-----|--------|-------|\n';
export const row = (status = 'Evaluated', url = 'https://jobs.example.com/acme/9f') => `| 214 | 2026-12-13 | Example Co | direct | Backend Engineer | 4.3/5 | ${status} | no | [219](reports/219-example-co-2026-12-13.md) | ${url} |\n`;
export const READ = '20261213-100000-aaaaaaaa';
export const DRAFT = '20261213-100100-bbbbbbbb';
export const WIN = '20261213-100200-cccccccc';
export const EMP = 'https://jobs.example.com/acme/9f';
export const settled = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => { setImmediate(r); }); };

export function world({ failKinds = [], writeMs = 0, write = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'lo-ocfix-'));
  const dataDir = join(root, 'data');
  const stateDir = join(dataDir, 'ui-state');
  mkdirSync(join(dataDir, 'career', 'data'), { recursive: true });
  mkdirSync(join(dataDir, 'career', 'output'), { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  const tracker = join(dataDir, 'career', 'data', 'applications.md');
  writeFileSync(tracker, HEAD + row());
  const list = [];
  const files = new Map();
  const claims = [];
  const writes = [];
  let n = 0;
  let oc;
  const runs = {
    start(kind, params) {
      const r = { id: `20261213-101500-${(++n).toString(16).padStart(8, '0')}`, kind, params: { ...params }, status: 'running', hasProposal: false, error: '', message: '', appliedLogId: null };
      list.push(r);
      const out = { ...r };
      if (failKinds.includes(kind)) { r.status = 'failed'; r.error = 'sync failure'; oc.onSettled({ ...r }); }
      return { ok: true, run: out };
    },
    get: (id) => { const r = list.find((x) => x.id === id); return r ? { ...r, params: { ...r.params } } : null; },
    list: () => list.map((r) => ({ ...r })),
    readFile: (id, name) => files.get(`${id}/${name}`) ?? null,
    proposal: () => ({ title: 't', sentence: 'Saved.', steps: [{ kind: 'saveCvPdf', params: {} }] }),
    cancelled: [],
    cancel(id) { const r = list.find((x) => x.id === id); if (r?.status !== 'running') return { ok: false }; r.status = 'cancelled'; this.cancelled.push(id); oc.onSettled({ ...r }); return { ok: true }; },
    claimApply(id) { const r = list.find((x) => x.id === id); claims.push(id); if (r.appliedLogId) return 'This proposal was already applied.'; r.appliedLogId = 'applying'; return ''; },
    finishApply(id, seq) { const r = list.find((x) => x.id === id); r.appliedLogId = !seq?.ok && (!seq || seq.busy || seq.failedAt === 0) ? null : 'applied'; },
  };
  const runWriteSequence = write ?? (async (steps) => { await new Promise((r) => { setTimeout(r, writeMs); }); writes.push(steps.map((s) => s.kind)); return { ok: true, busy: false, results: steps.map(() => ({ ok: true, data: {} })), changed: steps, failedAt: null, failed: null }; });
  oc = createOneClick({ stateDir, dataDir, runs, runWriteSequence, appendLog() {}, wait: async () => {}, busyMs: 0 });
  const store = createOneClickStore({ stateDir });
  const add = (kind, params, status = 'done', extra = {}) => { const id = `20261213-1030${String(list.length).padStart(2, '0')}-eeeeeeee`; const r = { id, kind, params, status, hasProposal: false, error: '', message: '', appliedLogId: null, ...extra }; list.push(r); return r; };
  const form = (runId, url = 'https://jobs.example.com/acme/apply') => { mkdirSync(join(stateDir, 'runs', runId), { recursive: true }); const text = JSON.stringify({ url, fields: [{ label: 'Full name', type: 'text' }] }); writeFileSync(join(stateDir, 'runs', runId, 'form.json'), text); files.set(`${runId}/form.json`, text); };
  // A job that drafted its answers and stopped at the answers step: retry 'answers' (or approve after it) goes on from here.
  function seed({ answers = { 'Full name': 'Alex Example' }, review = null, patch = {}, steps = {} } = {}) {
    list.push({ id: READ, kind: 'apply-read', params: {}, status: 'done' }, { id: DRAFT, kind: 'apply-prefill', params: { formRun: READ }, status: 'done' });
    form(READ);
    files.set(`${DRAFT}/answers.json`, JSON.stringify(answers));
    if (review) files.set(`${DRAFT}/review.json`, JSON.stringify(review));
    const job = store.create({ url: EMP, company: 'Example Co', title: 'Backend Engineer', employerUrl: EMP, formUrl: EMP, n: 214, report: 219, score: 4.3, reasons: [], warnings: [], ask: '', nearest: [], loginRun: null, viaLogin: false, confirmedHost: 'jobs.example.com', drafted: {}, check: null, current: 'answers', gate: 'pass', stopStep: 'answers', reasonText: 'x' });
    store.update(job.id, { status: 'stopped', steps: { employer: { status: 'done' }, cv: { status: 'done' }, cover: { status: 'done' }, read: { status: 'done', runId: READ }, draft: { status: 'done', runId: DRAFT }, answers: { status: 'stopped' }, ...steps }, ...patch });
    return job.id;
  }
  const answersFile = () => { const p = join(stateDir, 'apply-answers-n214.json'); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; };
  return { oc, runs, list, files, store, claims, writes, dataDir, stateDir, tracker, add, form, seed, answersFile, find: (k) => list.filter((r) => r.kind === k).at(-1) };
}
