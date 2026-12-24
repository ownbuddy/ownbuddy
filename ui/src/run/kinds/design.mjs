// Write kinds of the Design page. params: { input: { inputId, file }, dryRun? }, piped to ui-write design-set (see actions/design.mjs).
import { stdinKind } from './common.mjs';

export const KINDS = {
  designSet: stdinKind('design-set'),
};
