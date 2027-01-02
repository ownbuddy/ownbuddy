// Loaded before the app (node --import): Claude Code programs that the app starts talk to a made-up service on this computer
// and keep their settings in a made-up folder, so no account is used.
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

const real = cp.spawn;
const more = { ANTHROPIC_BASE_URL: process.env.MADE_UP_SERVICE, ANTHROPIC_API_KEY: 'made-up', CLAUDE_CONFIG_DIR: process.env.MADE_UP_CONFIG, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
cp.spawn = (program, args, options) => (/claude(\.exe)?$/i.test(String(program)) && Array.isArray(args) ? real(program, args, { ...options, env: { ...options?.env, ...more } }) : real(program, args, options));
syncBuiltinESMExports();
