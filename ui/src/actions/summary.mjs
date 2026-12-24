// The plain sentence for the result page and the log, and the row lists of a bulk run that stopped.
const rowOf = (s) => s?.params?.row ?? s?.params?.num ?? s?.params?.report ?? null;
const rowsText = (list) => (list.length === 1 ? `row ${list[0]}` : `rows ${list.join(', ')}`);

// Which rows a stopped run changed, which one failed and which were not run. Null unless it failed after the first step.
export function stopInfo(plan, seq) {
  if (seq.ok || seq.busy || seq.failedAt === null || plan.steps.length < 2) return null;
  return {
    failedRow: rowOf(plan.steps[seq.failedAt]),
    changedRows: seq.changed.map(rowOf),
    notRunRows: plan.steps.slice(seq.failedAt + 1).map(rowOf),
  };
}

// The script's check of the letter, in plain words (its own message names files and rules).
function letterRefusal(message) {
  const found = /absent from sources:\s*([\s\S]*?)\.(?= These|$)/.exec(message)?.[1];
  return `No PDF was made. ${found ? `Your CV does not show this: ${found}.` : 'Something in the letter is not in your CV.'} Change or remove it in your letter, or add it to your CV, then try again.`;
}

export function summarize(plan, seq, redact = (t) => t) {
  if (seq.busy) return seq.failed.message;
  if (!seq.ok && String(plan.action).startsWith('cover-pdf') && /Fact check failed/.test(seq.failed.message)) return letterRefusal(redact(String(seq.failed.message)));
  if (!seq.ok) {
    const why = redact(String(seq.failed.message || 'the script reported a problem')).replace(/\.+$/, '');
    const info = stopInfo(plan, seq);
    if (!info) return `This did not work: ${why}.`;
    const changed = info.changedRows.length ? `Changed: ${rowsText(info.changedRows)}.` : 'No row was changed.';
    const rest = info.notRunRows.length ? ` Not run: ${rowsText(info.notRunRows)}.` : ' Not run: none.';
    return `This did not work for row ${info.failedRow}: ${why}. ${changed}${rest}`;
  }
  if (seq.changed.length === 0) return 'Nothing needed changing.';
  return `Done. ${plan.sentence}`;
}
