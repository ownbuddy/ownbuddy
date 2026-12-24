// Run kind "apply-read": open the application page in a hidden browser and list its form fields. Fills and sends nothing.
// build(params, env) -> { error } or { program: 'node', key, args, label }. finalize is pure; the helper writes form.json itself.
import { val } from '../kinds/common.mjs';
import { applyUrl, runOut } from './apply-shared.mjs';

export const runKind = {
  name: 'apply-read',
  lane: 'browser',
  timeoutMs: 600000,
  // params: { url, n? }
  build(params, env) {
    const url = applyUrl(params?.url);
    if (!url) return { error: 'The application link must be a web address that starts with https.' };
    const args = ['read', '--url', val(url), '--out', runOut(env, 'form.json')].map((a) => (typeof a === 'string' ? a : { value: a.value, prefix: a.prefix }));
    return { program: 'node', key: 'applyHelper', args, label: 'Read the application form', contacts: [new URL(url).hostname] };
  },
  finalize() { return { artifacts: {}, proposal: null }; },
};
