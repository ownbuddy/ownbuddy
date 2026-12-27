// The target roles have one order of truth (modes/_shared.md -> Archetype Detection), and the default archetype
// names are never somebody's targets. Run: node test-all.mjs --only target-roles-rule
import { pass, fail, ROOT } from './helpers.mjs';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

const ok = (label, cond) => (cond ? pass(label) : fail(label));
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf-8');
const flat = (s) => s.replace(/\s+/g, ' ');

const shared = read('modes', '_shared.md');
const rule = flat(shared.split('## Archetype Detection')[1]?.split('\n## ')[0] ?? '');
const at = ['`modes/_profile.md`', '`target_roles.primary`', '`target_roles.archetypes`', 'No target roles are saved'].map((s) => rule.indexOf(s));
ok('_shared.md: _profile.md, then profile.yml, then nothing saved', at.every((i, n) => i >= 0 && (n === 0 || i > at[n - 1])));
ok('a list of roles counts like a table, as in the app (ui/src/data/score-ready.mjs)', [rule, flat(read('batch', 'batch-prompt.md'))].every((t) => /The table or list in `modes\/_profile\.md`/.test(t)));
ok('_shared.md: the list is never a target set', rule.includes('It is never a target set, in any case.'));
ok('_shared.md: no target saved does not mean North Star 1', rule.includes('Do not give 1 only because no target exists.'));
ok('_shared.md: level and Developer / Engineer are the same role', /differs only in level.*Developer \/ Engineer is the same role/.test(rule));

const sample = read('modes', '_profile.template.md').split('## Your Target Roles')[1].split('\n## ')[0];
const names = [...sample.matchAll(/^\| \*\*(.+?)\*\*/gm)].map((m) => m[1]);
ok('_shared.md: the untouched sample table (its six shipped rows) counts as no table',
  names.length === 6 && names.every((n) => rule.includes(n)) && rule.includes('counts as no table'));

const mdFiles = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? mdFiles(join(dir, e.name)) : e.name.endsWith('.md') ? [join(dir, e.name)] : []));
const files = [...mdFiles('modes'), join('batch', 'batch-prompt.md')];

// Each way the old rule was written: the default table as the target set, or as what is used without a table.
const OLD = [
  /is the target set/, /a match there (as a target|counts as targeted)/, /default (archetype )?table in `_shared\.md`/,
  /`_shared\.md`'s default table/, /standardtabellen (i `_shared\.md`|nedenfor målsettet)/, /classifique contra a tabela padrão/,
  /varsayılan tabloya göre sınıflandır/, /tablo hedef kümesidir/, /默认表分类/, /типовою таблицею `_shared\.md` і трактуйте/,
  /(tabellen i|die Tabelle in|le tableau de|tabel di|la tabella di|de tabel in|tabela w) `_shared\.md`/, /`_shared\.md`(의 표| की table)/,
];
const stale = files.filter((f) => OLD.some((re) => re.test(flat(read(f)))));
ok(`no rules file makes the default table a target set${stale.length ? `: ${stale.join(', ')}` : ''}`, stale.length === 0);

const POINTS = ['oferta.md', 'ofertas.md', 'gambit.md', 'ar/fursah.md', 'da/oferta.md', 'de/angebot.md', 'es/oferta.md',
  'fr/offre.md', 'hi/naukri.md', 'id/lowongan.md', 'it/annuncio.md', 'ja/kyujin.md', 'ko/gonggo.md', 'nb/stilling.md',
  'nb/_shared.md', 'nl/vacature.md', 'pl/oferta.md', 'pt/oferta.md', 'ru/oferta.md', 'tr/is-ilani.md', 'tr/_shared.md',
  'ua/oferta.md', 'vi/tuyen-dung.md', 'zh/oferta.md', 'zh-TW/oferta.md'];
const lost = POINTS.filter((f) => !/_shared\.md`? (→|->) Archetype(\s+)Detection/.test(flat(read('modes', f))));
ok(`every scoring mode points to the order of truth${lost.length ? `: ${lost.join(', ')}` : ''}`, lost.length === 0);

const batch = flat(read('batch', 'batch-prompt.md').split('#### Step 0 — Archetype Detection')[1]?.split('#### Block A')[0] ?? '');
ok('batch-prompt.md Step 0 has the same order',
  batch.indexOf('_profile.md') >= 0 && batch.indexOf('target_roles.primary') > batch.indexOf('_profile.md')
  && batch.indexOf('No target roles are saved') > batch.indexOf('target_roles.primary') && batch.includes('never a target set'));

// A translation that shows the six roles as a table of target roles says above it that they are examples.
// (ar, ja, ua, zh and zh-TW only list the words that give a role away, so they need no such line.)
const LINE = "Examples only, never the user's targets. The order of truth is modes/_shared.md -> Archetype Detection.";
const unmarked = 'da de es fr hi id it ko nb nl pl pt ru sg tr vi'.split(' ').filter((lang) => {
  const text = read('modes', lang, '_shared.md');
  const at2 = text.indexOf(LINE);
  return !(at2 >= 0 && /^\|\s*\*\*AI[ -]Platform/im.test(text.slice(at2).split('\n').slice(1, 6).join('\n')));
});
ok(`translated role tables are marked as examples${unmarked.length ? `: ${unmarked.join(', ')}` : ''}`, unmarked.length === 0);
