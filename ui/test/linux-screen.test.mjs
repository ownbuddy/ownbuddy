// On Linux the form helper is told where the screen is; nothing else is, and no other system changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { screenEnv } from '../src/run/linux.mjs';

test('only the form helper on Linux gets the screen, and only what is set', () => {
  const host = { DISPLAY: ':0', XAUTHORITY: '/h/.x', WAYLAND_DISPLAY: '', SECRET: 's' };
  assert.deepEqual(screenEnv('applyHelper', host, 'linux'), { DISPLAY: ':0', XAUTHORITY: '/h/.x' });
  assert.deepEqual(screenEnv('fetchJd', host, 'linux'), {});
  assert.deepEqual(screenEnv('applyHelper', host, 'darwin'), {});
  assert.deepEqual(screenEnv('applyHelper', host, 'win32'), {});
});
