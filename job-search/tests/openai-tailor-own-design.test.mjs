// openai-tailor.mjs: a person's own design file goes through the privacy filter like cv.md.
// Made-up data only, a temporary data folder, a local endpoint double.
//
// Run:  node test-all.mjs --only tests/openai-tailor-own-design.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url);
const EMAIL = 'jane.doe@example.org';

function tailor({ redact }) {
  const root = mkdtempSync(join(tmpdir(), 'tailor-own-design-'));
  try {
    mkdirSync(join(root, 'config'));
    mkdirSync(join(root, 'reports'));
    mkdirSync(join(root, 'data', 'templates'), { recursive: true });
    writeFileSync(join(root, 'config/profile.yml'),
      `candidate:\n  full_name: Jane Doe\n  email: ${EMAIL}\n  phone: "+49 151 12345678"\ncv:\n  template: mine\n${redact ? 'privacy:\n  redact_contact_info: true\n' : ''}`);
    writeFileSync(join(root, 'cv.md'), '# Jane Doe\nVerified experience.\n');
    writeFileSync(join(root, 'data', 'templates', 'cv-template.mine.html'),
      `<style>p{color:#111}</style><!-- write to ${EMAIL} -->\n<p>{{NAME}}</p>{{EXPERIENCE}}{{EDUCATION}}`);
    const jd = join(root, 'jd.txt');
    writeFileSync(jd, 'A local test posting.');
    const report = join(root, 'reports', '005-acme.md');
    writeFileSync(report, '# Evaluation: Acme\n');
    const sent = join(root, 'sent.json');
    const stub = join(root, 'endpoint.cjs');
    writeFileSync(stub, `globalThis.fetch = async (url, init) => { require('node:fs').writeFileSync(${JSON.stringify(sent)}, String(init.body));
      return { ok: true, json: async () => ({ choices: [{ message: { content: '<html><body>Verified CV</body></html>' } }] }) }; };`);
    const r = spawnSync(process.execPath, ['--require', stub, 'openai-tailor.mjs', '--jd', jd, '--report', report, '--url', 'http://127.0.0.1:7777/v1', '--model', 'local-fixture'], {
      cwd: ROOT, encoding: 'utf8',
      env: { ...process.env, JOB_SEARCH_ROOT: root, JOB_SEARCH_DATA_DIR: '', OPENAI_API_KEY: '' },
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return readFileSync(sent, 'utf-8');
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('with the privacy filter on, the own design file leaves without the contact details', () => {
  const body = tailor({ redact: true });
  assert.doesNotMatch(body, new RegExp(EMAIL.replace(/\./g, '\\.')));
  assert.match(body, /\{\{NAME\}\}/);
});

test('with the privacy filter off, nothing changes', () => {
  assert.match(tailor({ redact: false }), new RegExp(EMAIL.replace(/\./g, '\\.')));
});
