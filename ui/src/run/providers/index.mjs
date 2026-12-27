// The registry of AIs: the only ones a run can ever use. Claude everywhere; Codex (Beta) on macOS only, because it runs
// only inside the macOS block (../ai-block.mjs). Ollama (Beta) everywhere: it gets text only, and stays on this computer.
import { provider as claude } from './claude.mjs';
import { createCodex } from './codex.mjs';
import { provider as ollama } from './ollama.mjs';
import { createBlock } from '../ai-block.mjs';

export const provider = claude;
export const registryFor = (platform) => Object.freeze({ [claude.id]: claude, ...(platform === 'darwin' && { codex: createCodex({ block: createBlock() }) }), ollama });
export const REGISTRY = registryFor(process.platform);
