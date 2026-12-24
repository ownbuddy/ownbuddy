// Run kind "apply-drive": like apply-fill, and also moves through the Next buttons of a multi step form (up to 16 steps).
// It never clicks a submit control. build(params, env) -> { error } or { program: 'node', key, args, label }.
import { browserRun } from './apply-shared.mjs';

export const runKind = {
  name: 'apply-drive',
  lane: 'browser',
  timeoutMs: 3600000,
  // params: { url, n? }
  build: (params, env) => browserRun('drive', params, env),
  finalize() { return { artifacts: {}, proposal: null }; },
};
