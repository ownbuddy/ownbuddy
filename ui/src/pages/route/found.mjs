// "Found by your searches" (new look): the same block and forms on Next up and Find jobs.
import { html, mapHtml } from '../../html.mjs';
import { freshMatchesSection } from '../career-fresh-matches.mjs';

// here: the block sits on Find jobs, which then needs no link to "all in Find jobs".
export function foundBlock(ctx, { here = false } = {}) {
  return mapHtml(html`${freshMatchesSection(ctx)}`, (s) => {
    const out = s.replace('<h2>Fresh matches</h2>', '<h2>Found by your searches</h2>').replaceAll('>Add to pipeline</button>', '>Keep</button>')
      .replaceAll('>Evaluate</button>', '>Get match</button>').replace('found by scans in the last 7 days and not evaluated yet', 'found by searches in the last 7 days, with no match yet');
    return here ? out.replace(/<p class="see-all">[\s\S]*?<\/p>/, '') : out;
  });
}
