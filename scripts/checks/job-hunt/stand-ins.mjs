// Loaded before the app (node --import) by walk.mjs. The programs the app starts are the real ones, with three changes:
//  * Claude Code talks to a made-up service on this computer and keeps its settings in a made-up folder;
//  * the two scripts that ask an employer's site (the employer check, the posting text) are answered by this file;
//  * the form helper opens the made-up form next to this file instead of a web address.
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const FORM = new URL('form.html', import.meta.url).href;
export const EMPLOYER_URL = 'https://jobs.example.com/acme/1';

if (process.argv[1] === SELF) { // run as one of the two scripts
  const [, , what, ...rest] = process.argv;
  if (what === 'fetch-jd.mjs') console.log(`Backend Engineer at Acme Example, Berlin. ${'You build and run small, reliable services with the team. '.repeat(40)}`);
  else { JSON.parse(readFileSync(rest[rest.indexOf('--input') + 1], 'utf8')); console.log(JSON.stringify({ verdict: 'employer_url', match: 'origin', employerUrl: EMPLOYER_URL, live: 'open', complete: true })); }
} else {
  const real = cp.spawn;
  const claude = !process.env.MADE_UP_SERVICE ? {} : { ANTHROPIC_BASE_URL: process.env.MADE_UP_SERVICE, ANTHROPIC_API_KEY: 'made-up', CLAUDE_CONFIG_DIR: process.env.MADE_UP_CONFIG, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  cp.spawn = (program, args, options) => {
    if (!Array.isArray(args)) return real(program, args, options);
    if (/claude(\.exe)?$/i.test(String(program))) return real(program, args, { ...options, env: { ...options?.env, ...claude } });
    const script = basename(String(args[0] ?? ''));
    if (['fetch-jd.mjs', 'confirm-at-employer.mjs'].includes(script)) return real(program, [SELF, script, ...args.slice(1)], options);
    if (script === 'apply-helper.mjs') {
      const a = [...args];
      a[a.indexOf('--url') + 1] = FORM;
      const host = a.indexOf('--expect-host');
      if (host > 0) a.splice(host, 2);
      const hidden = process.env.WALK_WINDOW === '1' ? {} : { APPLY_HELPER_HEADLESS: '1' };
      return real(program, a, { ...options, env: { ...options?.env, APPLY_HELPER_TEST_FILE: '1', ...hidden } });
    }
    return real(program, args, options);
  };
  syncBuiltinESMExports();
}
