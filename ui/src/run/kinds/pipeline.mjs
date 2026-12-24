// Pipeline change kinds: status, PDF flag, tracker delete, inbox skip, follow-ups.
import { val, cleanText, postingUrl, NUM, DAY } from './common.mjs';
import { STATUS_ORDER } from '../../data/tracker.mjs';

export const PIPELINE_KINDS = {
  // params: { row, status, note?, replaceNote?, role?, on?, dryRun? } or { row, undo: true, dryRun? }
  setStatus(p) {
    if (!NUM.test(String(p.row))) return { error: 'The row must be a number' };
    const args = ['--row', String(p.row)];
    if (p.undo) {
      args.push('--undo');
    } else {
      if (!STATUS_ORDER.includes(p.status)) return { error: 'That status is not on the list' };
      args.push(p.status);
    }
    if (!p.undo && p.expect !== undefined && p.expect !== null) {
      if (!STATUS_ORDER.includes(p.expect)) return { error: 'The expected status is not on the list' };
      args.push('--expect-status', p.expect);
    }
    args.push('--source', 'web');
    if (!p.undo) args.push('--detach-jd-archive');
    const note = cleanText(p.note);
    if (!p.undo && note) args.push(val(note, '--note='));
    const old = cleanText(p.replaceNote);
    if (!p.undo && note && old) args.push('--replace-note', val(old)); // the note takes the place of this whole note
    const role = cleanText(p.role, 200);
    if (role) args.push('--role', val(role));
    if (p.on !== undefined && p.on !== null && p.on !== '') {
      if (!DAY.test(p.on)) return { error: 'The date must look like 2026-12-31' };
      args.push('--on', p.on);
    }
    if (p.dryRun) args.push('--dry-run');
    args.push('--json');
    return { key: 'setStatus', args };
  },
  // params: { report, dryRun? } (the NNN of the report, not the tracker number)
  markPdfReady(p) {
    if (!NUM.test(String(p.report))) return { error: 'The report must be a number' };
    const args = [String(p.report)];
    if (p.dryRun) args.push('--dry-run');
    args.push('--json');
    return { key: 'markPdfReady', args };
  },
  // params: { num, dryRun? } (tracker number)
  trackerDelete(p) {
    if (!NUM.test(String(p.num))) return { error: 'The number must be a number' };
    const args = ['delete', '--num', String(p.num)];
    if (p.dryRun) args.push('--dry-run');
    return { key: 'tracker', args };
  },
  // params: { url, undo? }
  inboxSkip(p) {
    const url = postingUrl(p.url);
    if (!url) return { error: 'The link must be a web address' };
    const args = ['--url', val(url)];
    if (p.undo) args.push('--undo');
    return { key: 'inboxSkip', args };
  },
  // params: { n, date?, channel?, contact?, note?, dryRun? } (n is the tracker number)
  followupLog(p) {
    if (!NUM.test(String(p.n))) return { error: 'The number must be a number' };
    const args = ['log', String(p.n)];
    if (p.date !== undefined && p.date !== null && p.date !== '') {
      if (!DAY.test(p.date)) return { error: 'The date must look like 2026-12-31' };
      args.push('--date', p.date);
    }
    if (p.channel !== undefined && p.channel !== null && p.channel !== '') {
      if (!['Email', 'LinkedIn', 'Phone', 'Other'].includes(p.channel)) return { error: 'That channel is not on the list' };
      args.push('--channel', p.channel);
    }
    const contact = cleanText(p.contact, 120);
    if (contact) args.push(val(contact, '--contact='));
    const note = cleanText(p.note, 500);
    if (note) args.push(val(note, '--note='));
    if (p.dryRun) args.push('--dry-run');
    args.push('--json');
    return { key: 'followupLog', args };
  },
  // params: { n, to, dryRun? }
  followupSnooze(p) {
    if (!NUM.test(String(p.n))) return { error: 'The number must be a number' };
    if (typeof p.to !== 'string' || !DAY.test(p.to)) return { error: 'The date must look like 2026-12-31' };
    const args = ['snooze', String(p.n), '--to', p.to];
    if (p.dryRun) args.push('--dry-run');
    args.push('--json');
    return { key: 'followupLog', args };
  },
};
