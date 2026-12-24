// Run kind "apply-fill": type your saved answers into the real form in Chrome, then wait until you close the window.
// It never clicks a submit control. build(params, env) -> { error } or { program: 'node', key, args, label }.
import { browserRun } from './apply-shared.mjs';

export const runKind = {
  name: 'apply-fill',
  lane: 'browser',
  timeoutMs: 3600000,
  // params: { url, n? }
  build: (params, env) => browserRun('fill', params, env),
  finalize() { return { artifacts: {}, proposal: null }; },
};
