// The registry of AIs: the only ones a run can ever use. Claude is the only one.
import { provider as claude } from './claude.mjs';

export const provider = claude;
export const REGISTRY = Object.freeze({ [claude.id]: claude });
