// The folder or file name for something a person named, in any script. A Latin name gives the usual plain slug. A name with
// letters or digits of another script keeps its Latin part and gets a short mark made from the whole name, so the name on
// disk stays plain ASCII (safe on every Mac, no path tricks, the app's addresses do not change) and different names never
// meet. '' when there is no letter or digit at all (only signs or emoji).
import { createHash } from 'node:crypto';
import { slugOf } from './notes-write.mjs';

export function nameSlug(name, max = 50) {
  const s = String(name ?? '').normalize('NFC').trim();
  if (!/[\p{L}\p{N}]/u.test(s)) return '';
  const latin = slugOf(s, max);
  if (latin && !/(?![\p{Script=Latin}0-9])[\p{L}\p{N}]/u.test(s)) return latin;
  const mark = createHash('sha256').update(s.toLowerCase()).digest('hex').slice(0, 8);
  return `${latin.slice(0, max - 9).replace(/-+$/, '') || 'topic'}-${mark}`;
}
