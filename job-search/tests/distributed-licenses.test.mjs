// tests/distributed-licenses.test.mjs — artifacts we redistribute must carry
// the license text their licenses require.
//
// Two shapes of the same omission:
//   - fonts/ ships OFL 1.1 font binaries (embedded in every rendered CV via
//     templates/resume-template.html). OFL 1.1 requires the license to
//     accompany redistribution, so every family in fonts/ needs an OFL file.
//   - the licence layout: root LICENSE plus THIRD-PARTY-NOTICES.md only.

import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { ROOT, pass, fail } from './helpers.mjs';

console.log('\nDistributed license files');

const FONTS = join(ROOT, 'fonts');
const families = new Set(
  readdirSync(FONTS)
    .filter(f => f.endsWith('.woff2'))
    .map(f => f.replace(/-latin(-ext)?\.woff2$/, '')),
);
for (const family of families) {
  const license = join(FONTS, `${family}-OFL.txt`);
  if (existsSync(license) && /SIL Open Font License, Version 1\.1/.test(readFileSync(license, 'utf8'))) {
    pass(`fonts/${family}-OFL.txt accompanies the ${family} font files`);
  } else {
    fail(`fonts/ ships ${family} without fonts/${family}-OFL.txt (OFL 1.1 requires the license with redistribution)`);
  }
}
if (existsSync(join(FONTS, 'README.md'))) pass('fonts/README.md names the upstream font sources');
else fail('fonts/README.md is missing — it should name the upstream source of each font family');

// Licence layout: one root LICENSE (MIT) and one THIRD-PARTY-NOTICES.md that
// keeps the original author's MIT notice. No other copies.
const REPO = join(ROOT, '..');
const rootLicense = join(REPO, 'LICENSE');
const licenseText = existsSync(rootLicense) ? readFileSync(rootLicense, 'utf8') : '';
if (/^MIT License\n\nCopyright \(c\) 2026 Shabeer Mohamed\n/.test(licenseText) && /Permission is hereby granted, free of charge/.test(licenseText)
  && /THE SOFTWARE IS PROVIDED "AS IS"/.test(licenseText)) {
  pass('root LICENSE is the MIT licence');
} else {
  fail('root LICENSE is missing or is not the full MIT licence text');
}
if (/THIRD-PARTY-NOTICES\.md/.test(readFileSync(join(REPO, 'README.md'), 'utf8'))) pass('README.md points to THIRD-PARTY-NOTICES.md');
else fail('README.md must point to THIRD-PARTY-NOTICES.md');

const notices = join(REPO, 'THIRD-PARTY-NOTICES.md');
const noticeText = existsSync(notices) ? readFileSync(notices, 'utf8') : '';
if (/Permission is hereby granted, free of charge/.test(noticeText) && /Copyright \(c\) 2026 Santiago Fern/.test(noticeText)
  && /THE SOFTWARE IS PROVIDED "AS IS"/.test(noticeText)) {
  pass('THIRD-PARTY-NOTICES.md holds the MIT notice and licence text');
} else {
  fail('THIRD-PARTY-NOTICES.md is missing or lacks the original MIT copyright notice and licence text');
}

const extra = [
  'LICENSE', 'antigravity-directory/LICENSE', 'claude-directory/LICENSE', 'cursor-directory/LICENSE',
  'openai-directory/LICENSE', 'plugins/_template/LICENSE', 'scaffolder/LICENSE',
].filter(f => existsSync(join(ROOT, f)));
if (extra.length === 0) pass('no other LICENSE copy exists inside job-search (except employers/, which keeps its own data licence)');
else fail(`extra licence copies must be removed: ${extra.join(', ')}`);
for (const f of ['THIRD_PARTY.md', 'ui/NOTICE.md']) {
  if (existsSync(join(REPO, f))) fail(`${f} must not exist; THIRD-PARTY-NOTICES.md is the one place`);
  else pass(`${f} is gone`);
}

for (const f of ['package.json', 'ui/package.json', 'job-search/package.json']) {
  const lic = JSON.parse(readFileSync(join(REPO, f), 'utf8')).license;
  if (lic === 'MIT') pass(`${f} licence field is MIT`);
  else fail(`${f} licence field is ${JSON.stringify(lic)}, expected "MIT"`);
}
