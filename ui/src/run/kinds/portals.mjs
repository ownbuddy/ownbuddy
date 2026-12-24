// Write kinds for portals: change the filter lists, or one company's careers address, in portals.yml.
// Both go through ui-write.mjs (lock, .bak copy, atomic write). Each returns { key, args } or { error }.
import { stdinKind, val } from './common.mjs';

export const TIERS = ['positive', 'negative', 'allow', 'block', 'alwaysAllow', 'blockHard'];

export const KINDS = {
  // params: { input: { inputId, file }, dryRun? }. The staged file holds { positive?: [], negative?: [], ... } and is piped to the
  // script on standard input (the lists may be longer than one argument may be). The script checks the lists.
  portalsFilters: stdinKind('portals-filters'),
  // params: { name, url, dryRun? } (name is a company in portals.yml; url is an https address)
  portalsSetUrl(p) {
    if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 120) return { error: 'The company name is missing' };
    if (typeof p.url !== 'string' || !/^https:\/\/[^\s"'\\]{1,480}$/.test(p.url)) return { error: 'The address must be a plain https address' };
    const args = ['portals-set-url', '--name', val(p.name), '--to', val(p.url)];
    if (p.dryRun) args.push('--dry-run');
    args.push('--json');
    return { key: 'uiWrite', args };
  },
  // params: { dryRun? } (makes the first portals.yml from the profile; never touches an existing one)
  portalsStart(p) {
    return { key: 'uiWrite', args: ['portals-start', ...(p.dryRun ? ['--dry-run'] : []), '--json'] };
  },
  // params: { name, url?, dryRun? } (a company name to find a public job board for and add; url: the careers page typed by the person)
  portalsAdd(p) {
    if (typeof p.name !== 'string' || !/^[\p{L}\p{N} .&'][\p{L}\p{M}\p{N} .&'-]{0,79}$/u.test(p.name)) return { error: 'The company name is not valid' };
    if (p.url !== undefined && (typeof p.url !== 'string' || !/^https:\/\/[^\s"'\\]{1,480}$/.test(p.url))) return { error: 'The address must be a plain https address' };
    return { key: 'uiWrite', args: ['portals-add', '--name', val(p.name), ...(p.url ? ['--to', val(p.url)] : []), ...(p.dryRun ? ['--dry-run'] : []), '--json'] };
  },
};
