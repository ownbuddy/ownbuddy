// Runs the rules over git output: a list of paths and a unified diff.
import { spawnSync } from 'node:child_process';
import { COMPANY_RULE_SKIP_PATHS, LINK_RULE_SKIP_PATHS, blockedPath, foreignRepos, scanLine } from './rules.mjs';

/** Paths that must not be committed, with the reason for each. */
export function scanPaths(paths) {
  return paths.map((p) => ({ path: p, why: blockedPath(p) })).filter((x) => x.why);
}

/**
 * Scans the added lines of a unified diff (git diff -U0). Returns findings
 * with file and line number. Binary files carry no "+" lines and are skipped.
 */
export function scanDiff(diff, ctx) {
  const findings = [];
  let file = null;
  let lineNo = 0;
  let prev = '';
  for (const raw of diff.split('\n')) {
    const afterMinus = prev.startsWith('--- ');
    prev = raw;
    // "+++ b/file" is a header only right after "--- a/file"; inside a hunk an
    // added line that itself starts with "++" also shows as "+++".
    if (afterMinus && raw.startsWith('+++ ')) {
      file = raw.slice(4).replace(/^b\//, '').replace(/^"b\/(.*)"$/, '$1');
      continue;
    }
    if (raw.startsWith('diff --git ')) { file = null; continue; }
    if (raw.startsWith('@@')) {
      const m = raw.match(/\+(\d+)/);
      lineNo = m ? Number(m[1]) : 0;
      continue;
    }
    if (raw.startsWith('+') && file && file !== '/dev/null') {
      const text = raw.slice(1);
      const skipCompanies = COMPANY_RULE_SKIP_PATHS.some((re) => re.test(file));
      if (ctx.owners && !LINK_RULE_SKIP_PATHS.some((re) => re.test(file))) {
        for (const link of foreignRepos(text, ctx.owners)) findings.push({ file, line: lineNo, kind: 'link', label: 'a link to another GitHub repository', value: link });
      }
      // Long lines (minified JSON, exports) are scanned in overlapping chunks.
      for (let i = 0; i < text.length || i === 0; i += 4000) {
        const lineCtx = skipCompanies ? { ...ctx, companies: [] } : ctx;
        for (const f of scanLine(text.slice(i, i + 4200), lineCtx)) findings.push({ file, line: lineNo, ...f });
        if (text.length <= 4200) break;
      }
      lineNo++;
    }
  }
  return findings;
}

/** Runs gitleaks with the given arguments. Returns { ran, ok, output }. */
export function runGitleaks(args, cwd) {
  const r = spawnSync('gitleaks', [...args, '--redact', '--no-banner', '--exit-code', '1'], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error && r.error.code === 'ENOENT') return { ran: false, ok: false, output: 'gitleaks is not installed (brew install gitleaks).' };
  return { ran: true, ok: r.status === 0, output: `${r.stdout || ''}${r.stderr || ''}`.trim() };
}

export function report(title, pathHits, findings) {
  const lines = [];
  if (pathHits.length) {
    lines.push(`\n${title}: personal data paths staged (these belong in the data folder, outside the repo):`);
    for (const h of pathHits.slice(0, 50)) lines.push(`  ${h.path}  (${h.why})`);
    if (pathHits.length > 50) lines.push(`  ... and ${pathHits.length - 50} more`);
  }
  if (findings.length) {
    lines.push(`\n${title}: secrets or personal details in added lines:`);
    for (const f of findings.slice(0, 80)) lines.push(`  ${f.file}:${f.line}  ${f.label}: ${f.value}`);
    if (findings.length > 80) lines.push(`  ... and ${findings.length - 80} more`);
    lines.push('\n  If a value is a made-up example, add the exact string to .githooks/allowlist.txt.');
    lines.push('  Never allowlist a real address, number or key: move it to the data folder instead.');
    if (findings.some((f) => f.kind === 'link')) lines.push('  A repository the code really needs: add its owner to .githooks/known-github-owners.txt. A credit: put it in THIRD-PARTY-NOTICES.md.');
  }
  return lines.join('\n');
}
