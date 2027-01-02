// Actions of a pasted list of jobs. paste-jobs reads the pasted text locally: one job link goes on to Apply for me as
// today (its own confirm page); many jobs show ONE confirm page (how many, what is already in the lists, what Claude
// reads, the cost), then the list is read and scored. paste-apply has its own confirm page too: Apply for me runs for
// each ticked job. The other actions are direct: they act only inside a list the founder already confirmed.
// Pasted text is data: it is never read as an instruction. The pasted text itself is not kept, only the jobs read from it.
import { scoredRow, scoredText, scoredLink } from '../data/scored.mjs';
import { one, HttpError } from '../http.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { cleanText, postingUrl } from '../run/kinds/common.mjs';
import { parseJobPaste, MAX_PASTE_CHARS } from '../data/job-paste.mjs';
import { knownJobs, alreadyHave } from '../data/paste-dedupe.mjs';
import { LEVELS } from '../data/paste-gaps.mjs';
import { estimateRunCost, formatRunCostEstimate } from '../run/cost.mjs';
import { actions as oneClick } from './one-click.mjs';
import { stage } from './stage.mjs';
import { runWriteSequence } from '../run/exec.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';
import { looksLikeReply, readReply } from '../data/reply-read.mjs';
import { actions as statusActions } from './status.mjs';
import { here } from '../phone/words.mjs';

export const NONE = 'I could not find any jobs in that text. On LinkedIn, open the search results, select all, copy and paste here.';
const pageOf = (id) => `/career/paste/${id}`;
const need = (ctx) => { if (!ctx.paste) throw new HttpError(503, 'Paste many jobs is not available.'); return ctx.paste; };
const listId = (fields) => { const id = one(fields, 'id'); return RUN_ID_RE.test(id) ? id : ''; };
const item = (fields) => { const v = one(fields, 'i'); return /^\d{1,3}$/.test(v) ? Number(v) : null; };
const cost = (ctx, kind, n) => {
  const e = estimateRunCost(ctx.runs?.list?.() ?? [], kind);
  return e.tokens ? formatRunCostEstimate({ tokens: e.tokens * n, usd: Number(((e.usd || 0) * n).toFixed(2)) }) : 'uses your Claude plan (no earlier runs to estimate from)';
};
const fail = (r) => { if (!r || r.ok === false) throw new HttpError(409, cleanText(String(r?.error || 'That could not be done now.'), 300)); };

// A pasted employer reply: the same plan as Set status (its undo too), worded around the reply. No Claude, no network.
function replyPlan(reply) {
  const base = statusActions.status.plan({ rows: reply.rows, status: reply.to, note: cleanText(`Employer reply: ${reply.words}`, 200) });
  const first = reply.rows[0];
  return {
    ...base,
    generic: true,
    logArgs: { reply: { type: reply.type, to: reply.to, rows: reply.rows.map((r) => r.num) } }, // the log keeps no words from the email
    sentence: `This reads as ${reply.words} from ${first.company}. ${base.sentence}`,
    rows: [
      ...base.rows,
      reply.evidence.length ? `Words that decided it: ${reply.evidence.map((e) => `"${e}"`).join(', ')}.` : here('Read on this computer, without Claude.'),
      'If this is not right, press Cancel and change the status on the job page yourself. The email text is not kept.',
      ...(reply.to === 'Interview' ? ['Once you know the interview date, add it in Reminders so you get a nudge the day before.'] : []),
    ],
    back: `/career/applications/${first.num}`,
  };
}

const direct = (validate, act) => ({
  direct: true,
  validate,
  async runDirect(args, ctx) {
    const r = await act(need(ctx), args, ctx);
    fail(r);
    return { redirect: `${pageOf(args.id)}${r.anchor ? `#${r.anchor}` : ''}` };
  },
});
const idOnly = (fields) => { const id = listId(fields); return id ? { args: { id } } : { error: 'That list is not known.' }; };

export const actions = {
  'paste-jobs': {
    scores: (args) => !args.reply,
    validate(fields, ctx) {
      const text = one(fields, 'text').slice(0, MAX_PASTE_CHARS);
      if (!text.trim()) return { error: 'The box is empty. Paste a job link, a list of jobs, or an email from an employer.' };
      if (looksLikeReply(text)) { // an email from an employer: read here, matched to a tracker row, never kept
        const r = readReply(text, ctx.dataDir);
        const rows = r.rows.filter((x) => x.to);
        if (!rows.length) return { error: r.reason };
        return { args: { reply: { type: r.type, words: r.words, evidence: r.evidence, to: rows[0].to, rows: rows.map(({ to, ...x }) => x) } } };
      }
      const p = parseJobPaste(text);
      // From a phone one link is only scored, as a list of one: "Apply for me" can open a window on the Mac.
      if (p.mode === 'one-link' && ctx.phone) Object.assign(p, { mode: 'many', jobs: [{ title: '', company: '', location: '', posted: '', url: p.url }] });
      if (p.mode === 'one-link') return oneClick['one-click-start'].validate(new URLSearchParams({ url: p.url }), ctx);
      if (p.mode === 'none') return { error: NONE };
      let index = new Map();
      try { index = knownJobs(ctx.dataDir, ctx.today); } catch { /* nothing known yet */ }
      const scored = p.jobs.map((j) => scoredRow(ctx.dataDir, j.url));
      const have = p.jobs.filter((j, i) => scored[i] || alreadyHave(j, index)).length;
      if (have === p.jobs.length && !p.extra.length) return { error: `You already have ${have === 1 ? 'this job' : `these ${have} jobs`} in My jobs or on your list. Nothing new to read.` };
      return { args: { many: { jobs: p.jobs, extra: p.extra, ignored: p.ignored, total: p.total }, have, scored: scored.filter(Boolean) } };
    },
    plan(args, ctx) {
      if (args.reply) return replyPlan(args.reply);
      if (!args.many) return { ...oneClick['one-click-start'].plan(args, ctx), single: true };
      const { jobs, extra } = args.many;
      const fresh = jobs.length - args.have;
      const rows = [
        `Found ${args.many.total} ${args.many.total === 1 ? 'job' : 'jobs'} in the paste.${extra.length ? ` The first ${jobs.length} are read now; the other ${extra.length} are added to your Inbox for later.` : ''}`,
        args.have ? `${args.have} you already have in your tracker or Inbox. They are skipped.` : 'None of them is in your tracker or Inbox yet.',
        `${fresh === 1 ? 'For the 1 new job' : `For each of the ${fresh} new jobs`}: look for it on the employer's own careers page (public job boards, no Claude), then score it with the same check as Evaluate a job link.${fresh === 1 ? '' : ' Two are scored at the same time when Settings allow it.'}`,
        'Claude reads: your CV, your profile, your custom notes and the posting text. It has no web access and cannot change any file. What it reads is sent to Anthropic.',
        `Estimated cost: ${cost(ctx, 'evaluate', fresh)} for ${fresh} scoring ${fresh === 1 ? 'run' : 'runs'}. A Claude usage limit pauses the scoring; it goes on by itself when the limit resets.`,
        'Nothing is saved to your tracker and nothing is applied to until you tick jobs and approve.',
      ];
      const done = args.scored ?? [];
      rows.push(...done.map(scoredText));
      return { ...(done.length ? { links: done.map(scoredLink) } : {}), sentence: `Read ${jobs.length} pasted ${jobs.length === 1 ? 'job' : 'jobs'} and score the new ones.`, rows, warning: null, steps: [], asks: [{ kind: 'evaluate', params: {} }], back: '/career/one-click', snapshot: null, undo: null };
    },
    async confirmed(plan, ctx) {
      if (!plan.args.many) return oneClick['one-click-start'].confirmed(plan, ctx);
      const { extra } = plan.args.many;
      let note = '';
      if (extra.length) { // more than 50: the rest wait in the Inbox (the same write as Add to Inbox on Find jobs)
        const offers = extra.map((j) => ({ url: j.url, company: j.company, title: j.title, location: j.location })); // no link: the write adds a search link
        const seq = await (ctx.writeSequence ?? runWriteSequence)([{ kind: 'inboxAdd', params: { input: stage(ctx, 'scan-input.json', JSON.stringify({ offers })) } }], { jobSearchDir: jobSearchDirOf(ctx.rootDir), dataDir: ctx.dataDir });
        note = seq.ok ? '' : '?inbox=failed';
      }
      const list = need(ctx).run.create({ mode: 'many', ...plan.args.many });
      return { redirect: `${pageOf(list.id)}${note}` };
    },
  },
  'paste-apply': {
    validate(fields) {
      const id = listId(fields);
      if (!id) return { error: 'That list is not known.' };
      const picked = fields.getAll('pick').filter((v) => /^\d{1,3}$/.test(v)).map(Number);
      if (!picked.length) return { error: 'Tick at least one job to apply to.' };
      return { args: { id, picked, words: cleanText(one(fields, 'words'), 300) } };
    },
    plan({ id, picked, words }, ctx) {
      const list = need(ctx).run.get(id);
      if (!list) throw new HttpError(404, 'That list is not known.');
      const jobs = list.items.filter((it) => picked.includes(it.i) && it.score === 'done');
      const rows = [
        ...jobs.slice(0, 10).map((it) => `${it.company}, ${it.title} (score ${Number(it.value).toFixed(1)})`), ...(jobs.length > 10 ? [`and ${jobs.length - 10} more`] : []),
        words ? `Your words for the order: "${words}". Otherwise the highest score goes first.`
          : list.words ? `Wishes read from your paste, used for the order: "${list.words}". To ignore them, go back and type your own order words.` : 'Highest score first. You can change the order while they wait.',
        'Each job runs Apply for me, one at a time: its evaluation is saved as a report and a tracker row, then the CV, the cover letter and the form answers are made, and you check each form before anything is typed.',
        `Estimated cost: ${cost(ctx, 'pdf', jobs.length)} for the CVs, plus the cover letters and form answers.`,
        'A job that needs you (sign in, the check page) waits without holding up the next one. Ownbuddy never clicks Submit and never types a password.',
      ];
      return { sentence: `Apply to ${jobs.length} ${jobs.length === 1 ? 'job' : 'jobs'}, one at a time.`, rows, warning: null, steps: [], back: '/career/one-click', snapshot: null, undo: null };
    },
    confirmed(plan, ctx) {
      fail(need(ctx).apply.start(plan.args.id, plan.args.picked, plan.args.words));
      return { redirect: pageOf(plan.args.id) };
    },
  },
  'paste-link': direct((fields) => {
    const id = listId(fields);
    const i = item(fields);
    const url = postingUrl(one(fields, 'url').trim());
    if (!id || i === null) return { error: 'That job is not known.' };
    if (!url || !/^https:\/\//i.test(url)) return { error: 'Paste the link of the job posting, starting with https.' };
    return { args: { id, i, url } };
  }, (p, { id, i, url }) => p.run.setLink(id, i, url)),
  'paste-gaps': direct((fields) => {
    const id = listId(fields);
    const i = item(fields);
    if (!id || i === null) return { error: 'That job is not known.' };
    const answers = {};
    for (const k of fields.getAll('q').slice(0, 6)) {
      const key = cleanText(k, 200);
      const level = one(fields, `level:${key}`);
      if (Object.hasOwn(LEVELS, level)) answers[key] = { level, note: cleanText(one(fields, `note:${key}`), 200) };
    }
    const more = cleanText(one(fields, 'more'), 300);
    if (more) answers._more = { level: 'yes', note: more };
    return { args: { id, i, answers, save: one(fields, 'save') === '1' } };
  }, (p, { id, i, answers, save }) => p.answerGaps(id, i, answers, { save })),
  'paste-move': direct((fields) => {
    const g = idOnly(fields);
    const i = item(fields);
    const dir = one(fields, 'dir');
    if (g.error || i === null || !['up', 'down'].includes(dir)) return { error: 'That move is not known.' };
    return { args: { ...g.args, i, dir: dir === 'up' ? -1 : 1 } };
  }, (p, { id, i, dir }) => p.apply.move(id, i, dir)),
  'paste-pause': direct(idOnly, (p, { id }) => p.apply.pause(id)),
  'paste-resume': direct(idOnly, (p, { id }) => p.apply.resume(id)),
  'paste-stop': direct(idOnly, (p, { id }) => p.apply.stopAfter(id)),
};
