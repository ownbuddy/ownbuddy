// New look: the sentences the app writes itself (run titles, refusals, summaries) use the new names. They reach the page
// as values, so only appLine() renames them. What a person wrote inside such a sentence stays as written.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { marking } from '../src/look/theirs.mjs';
import { appLine } from '../src/look/words.mjs';
import { render as runPage } from '../src/pages/career-run.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { plainName } from '../src/data/asks.mjs';
import { makeTemp, writeFiles } from './helpers.mjs';

const OLD = /\b(Pipeline|pipeline|Inbox|inbox|Tracker|tracker|scans?|Scan|Cold pitch|[Ff]ollow(ed)?[- ]?ups?|[Ff]orm helper|Runs page|evaluat\w*|Evaluat\w*|Assistant|Apply for me)\b/;
const line = (text) => marking.run(true, () => appLine(text));
const THEIRS = 'Inbox Scan Pipeline Ltd';

test('every run title, its note and its refusal reads with the new names', (t) => {
  const { dataDir, rootDir, cleanup } = makeTemp();
  t.after(cleanup);
  writeFiles(dataDir, { 'career/cv.md': '# Maya Sample\n', 'career/config/profile.yml': 'candidate:\n  full_name: Maya Sample\n' });
  const env = { dataDir, jobSearchDir: join(rootDir, 'job-search'), stateDir: join(dataDir, 'ui-state'), runId: null, today: '2026-12-23' };
  const samples = [{}, { url: 'https://example.com/jobs/1' }, { id: '00000000-0000-4000-8000-000000000000', company: 'Examplia', name: 'Examplia', message: 'hello', sinceDays: '3', report: '1', text: 'hello' }];
  const bad = [];
  let titles = 0;
  for (const [kind, def] of Object.entries(RUN_KINDS)) {
    const shown = [plainName(kind)];
    for (const params of samples) {
      let b;
      try { b = def.build(params, env); } catch { continue; }
      if (b?.label) titles += 1;
      shown.push(b?.label, b?.writes, b?.error);
    }
    for (const s of shown.filter((v) => typeof v === 'string' && v)) if (OLD.test(line(s))) bad.push(`${kind}: ${line(s)}`);
  }
  assert.ok(titles > 10, `only ${titles} titles`);
  assert.deepEqual([...new Set(bad)], []);
});

test('refusals, summaries and saved matches: the app words change, the person words do not', () => {
  const SENTENCES = [
    'There is no tracker file.', 'There is no inbox file.', 'There is no inbox line 3.', `Skip inbox ${THEIRS}.`, `Restore inbox ${THEIRS} to the open list.`,
    'No shortlisted job is waiting in the inbox.', 'That job is not waiting in the inbox.',
    'Nothing to add: those roles are already in your Inbox or your tracker.', 'Nothing to add: that role is already in your Inbox or your tracker.',
    'That scan is not known.', 'The results of that scan could not be read.', 'That role is not a fresh match in the scan history.', 'Give the scan a name.',
    'That scheduled scan is not known.', 'No scan is due right now.', 'The scanner returned no readable result.',
    'The scan schedule is on. It checks every 15 minutes whether a scan is due.', 'The scan schedule could not be removed. Restart your computer, then try again.',
    'The follow-up number is not a number.', 'There is no logged follow-up 4.', `Remove the follow-up logged on 2026-01-12 for ${THEIRS}.`,
    'This follow-up changed since you asked; please look again.',
    'The posting looks closed or expired, so nothing was evaluated.', 'No report 4 was found. Evaluate this posting first.',
    'That tracker row was not found.', 'The report was saved, but its tracker row could not be found.', 'Nothing was saved, so there is no tracker row to go on with.',
    'The report is missing a numeric score, so the tracker row cannot be built.', 'The report has no Machine Summary, so the tracker row cannot be built from it.',
    'There is too little in your tracker for advice yet.', 'Advice needs at least 5 applications in your tracker. You have 2.',
    '2 you already have in your tracker or Inbox. They are skipped.', 'None of them is in your tracker or Inbox yet.',
    `Save the evaluation of ${THEIRS}`, `Save this evaluation as the next report and add ${THEIRS}, Engineer, to the Pipeline with the score 4.2.`,
    'Make the tailored CV PDF for report 4 in the Standard design (page format a4) and mark it ready in the Pipeline.',
    `Done. Start a run: Cold pitch · ${THEIRS}.`, `Start a run: Assistant: ${THEIRS}`, `Look at the failed run: Cold pitch · ${THEIRS}`,
  ];
  for (const s of SENTENCES) {
    const out = line(s);
    assert.equal(out.includes(THEIRS), s.includes(THEIRS), out);
    assert.doesNotMatch(out.replaceAll(THEIRS, ''), OLD, s);
    assert.equal(appLine(s), s, 'classic keeps the line');
  }
});

test('the button that saves a result says where it saves, and never sounds like sending an application', async () => {
  const button = async (look, kind) => {
    const run = { id: 'r1', kind, status: 'done', hasProposal: true, params: {} };
    const ctx = { look, csrf: 'x', dataDir: '/nowhere', params: { runId: 'r1' }, runs: { get: () => run, events: () => [], readFile: () => null, files: () => [], proposal: () => ({ title: 't', sentence: 's', steps: [] }) } };
    return /<button type="submit" class="btn btn-primary">([^<]*)<\/button>/.exec((await runPage(ctx)).body.__html)?.[1];
  };
  assert.equal(await button('route', 'evaluate'), 'Save to My jobs');
  assert.equal(await button('route', 'pdf'), 'Review the change');
  assert.equal(await button('classic', 'evaluate'), 'Review and apply');
});
