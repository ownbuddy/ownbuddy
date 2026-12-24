// Can this computer turn voice into text, and is the download done? Read only: it looks at files, it starts nothing.
// scripts/transcribe.sh checks the same things again and is the one that decides. Voice needs a Mac with an Apple chip and
// either the voice tool from before or python3 3.9 or newer; ffmpeg is not needed.
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { cpus, homedir } from 'node:os';
import { join } from 'node:path';

export const CANNOT = 'Voice does not work on this Mac yet. Typing works everywhere.';
export const NO_DOWNLOAD = 'The voice tool could not be downloaded. Check your internet connection and free disk space, then try again.';
export const FIRST_TIME = 'The first time, Ownbuddy downloads its voice tool, about 3 GB, from the internet. This happens once. Your voice stays on this computer.';

const MODEL = 'models--mlx-community--whisper-large-v3-mlx';
const CLT = ['/Library/Developer/CommandLineTools/usr/bin/python3', '/Applications/Xcode.app/Contents/Developer/usr/bin/python3'];

// Tests only: a made-up machine. While tests run and none is given, voice works and nothing on this Mac is looked at.
export const voiceMachine = { current: null };

// A download made under the earlier name (about 3 GB) is used where it is.
export const venvIn = (share) => [join(share, 'ownbuddy-whisper'), join(share, 'life-ops-whisper')].find((p) => existsSync(p)) ?? join(share, 'ownbuddy-whisper');

function realMachine() {
  return {
    platform: process.platform, apple: process.arch === 'arm64' || /^Apple/.test(cpus()[0]?.model ?? ''), home: homedir(),
    venv: process.env.OWNBUDDY_WHISPER_VENV || venvIn(join(homedir(), '.local', 'share')),
    // /usr/bin/python3 is only a stand-in until Apple's developer tools are there, so it is looked for in their folders.
    pythons: ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', ...CLT],
  };
}

// True unless the path says it is an older Python than 3.9.
function newEnough(path) {
  try {
    const minor = /(?:Versions\/|python@)3\.(\d+)/.exec(realpathSync(path))?.[1];
    return minor === undefined || Number(minor) >= 9;
  } catch { return false; }
}

function hasModel(home) {
  const dir = join(home, '.cache', 'huggingface', 'hub', MODEL, 'snapshots');
  try { return readdirSync(dir).some((s) => existsSync(join(dir, s, 'weights.npz'))); } catch { return false; }
}

// -> { works, downloaded }
export function voiceState(machine = voiceMachine.current) {
  if (!machine && process.env.NODE_TEST_CONTEXT) return { works: true, downloaded: true };
  const m = machine ?? realMachine();
  const tool = existsSync(join(m.venv, 'bin', 'python'));
  const works = m.platform === 'darwin' && m.apple && (tool || m.pythons.some(newEnough));
  return { works, downloaded: works && tool && hasModel(m.home) };
}
