// What happens when a run's process ends: the status, the cost, the output file, the kind's artifacts and proposal.
import { isValidName } from '../state.mjs';
import { checkProposal } from './run-support.mjs';
import { tidyMarkers, withMarker } from './text-answers.mjs';
import { logWords } from '../phone/request.mjs';

export function settleRun({ r, kind, o, finish, saveInRun, copy, dataDir, jobSearchDir, persist, changed, startNext, ai }) {
  // the parsers were written for Claude: their words say the name of the AI that did answer
  const byName = (t) => (ai && ai.id !== 'claude' ? String(t).replace(/^Claude\b/, ai.label).replace(/^([\w ]+ could not read this letter: )Claude\b/, `$1${ai.label}`) : String(t));
  if (r.status === 'cancelled') { persist(r); changed(); return; }
  if (o.timedOut) { r.error = 'The run took too long and was stopped.'; return finish(r, 'failed'); }
  if (o.blocked) { r.error = o.agent.blocked; return finish(r, 'failed'); } // nothing of it is parsed, proposed or saved
  const output = o.isAi ? (o.result?.text || o.texts.join('\n\n')) : o.plain;
  if (o.result && (o.result.usd !== null || o.result.tokens !== null)) r.cost = { tokens: o.result.tokens, usd: o.result.usd };
  const strict = !!o.agent?.strict; // it must say that it finished, and have an answer
  const ok = (kind.okCodes ?? [0]).includes(o.code) && (strict ? !!o.result?.ok && output.trim() !== '' : !o.isAi || (o.result ? o.result.ok : output.trim() !== ''));
  if (!ok) {
    const line = (s) => String(s).split(/\r?\n/).find((l) => l.trim())?.trim() ?? '';
    const said = typeof kind.failMessage === 'function' ? kind.failMessage(o.code, r.params) : ''; // a kind may explain its own exit codes
    r.error = said || (o.isAi && o.result && !o.result.ok && line(o.result.text)) || o.heard || (strict && o.agent.failed('')) || line(o.stderrTail) || (o.code === 0 ? 'The run produced no output.' : 'The program stopped with an error.');
    r.error = r.error.slice(0, 500);
    if (o.result?.sent === false) r.unsent = true; // the adapter refused before it passed the text on
    return finish(r, 'failed');
  }
  saveInRun(r.id, 'output.md', output);
  const answer = ai && !ai.can.includes('files') ? withMarker(tidyMarkers(output), kind.data) : output;
  let proposal = null;
  let next = null;
  if (typeof kind.finalize === 'function') {
    let fin;
    try { fin = kind.finalize(answer, { ...copy(r), runId: r.id, params: r.params, exitCode: r.exitCode, sawError: !!(o.result && !o.result.ok) || /\S/.test(o.stderrTail || ''), today: o.today, dataDir, jobSearchDir }) || {}; } catch { fin = { error: 'The result could not be read.' }; }
    if (fin.error) { r.error = byName(fin.error).slice(0, 500); return finish(r, 'failed'); }
    for (const [name, text] of Object.entries(fin.artifacts || {})) {
      if (isValidName(name) && typeof text === 'string') saveInRun(r.id, name, text);
    }
    if (typeof fin.label === 'string' && fin.label) r.label = fin.label.slice(0, 200); // what it turned out to be about
    if (typeof fin.message === 'string' && fin.message) r.message = byName(fin.message).slice(0, 2000);
    if (Array.isArray(fin.warnings)) r.warnings = fin.warnings.map((w) => String(w).slice(0, 300)).slice(0, 10);
    if (fin.next && typeof fin.next.kind === 'string') next = fin.next; // a second run that goes on from this one (evaluate: fetch, then score)
    if (fin.proposal) {
      proposal = checkProposal(fin.proposal);
      if (!proposal) { r.error = 'The result could not be turned into a safe proposal.'; return finish(r, 'failed'); }
      saveInRun(r.id, 'proposal.json', `${JSON.stringify(proposal, null, 2)}\n`);
      r.hasProposal = true;
    }
  }
  if (typeof kind.save === 'function') { // a kind whose result the app itself writes (notes-summary): only after a good finalize
    let saved;
    try { saved = kind.save(answer, { runId: r.id, params: r.params, dataDir, jobSearchDir }) || {}; } catch (e) { console.error(`ownbuddy ui: save error: ${logWords(e)}`); saved = { error: 'The result could not be saved.' }; }
    if (saved.error) { r.error = byName(saved.error).slice(0, 500); return finish(r, 'failed'); }
    if (saved.message) r.message = String(saved.message).slice(0, 2000);
  }
  if (next) r.chained = true; // a step of a longer task: the next run tells the person (Mac alerts)
  finish(r, 'done');
  if (next && typeof startNext === 'function') { try { startNext(next.kind, next.params || {}); } catch { /* the founder can start it again */ } }
}
