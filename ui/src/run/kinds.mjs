// What each change kind turns its plain parameters into: { key, args } or { error }. Pure, runs nothing.
// The kinds live in kinds/<area>.mjs; this file merges them and re-exports the shared helpers.
import { PIPELINE_KINDS } from './kinds/pipeline.mjs';
import { KINDS as aiApp } from './kinds/ai-app.mjs';
import { KINDS as setup } from './kinds/setup.mjs';
import { KINDS as scan } from './kinds/scan.mjs';
import { KINDS as cvStudio } from './kinds/cv-studio.mjs';
import { KINDS as insight } from './kinds/insight.mjs';
import { KINDS as portals } from './kinds/portals.mjs';
import { KINDS as design } from './kinds/design.mjs';

import * as common from './kinds/common.mjs';

export const { val, cleanText, MAX_VALUE } = common;

export const WRITE_KINDS = Object.freeze({ ...PIPELINE_KINDS, ...aiApp, ...setup, ...scan, ...cvStudio, ...insight, ...portals, ...design });
