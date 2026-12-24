// The text a person could still read on a personal page while private details are hidden. It follows the list in static/base.css.
const SAFE_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'nav', 'button', 'label', 'legend', 'th', 'summary', 'svg']);
const SAFE_CLASSES = ['btn', 'note', 'empty', 'safe'];
const HIDDEN = ['private', 'sens', 'chip', 'md', 'report', 'preview', 'sr', 'sr-only', 'visually-hidden']; // blurred, behind dots, or only for a screen reader
const VOID = new Set(['meta', 'link', 'input', 'br', 'hr', 'img', 'path', 'rect', 'circle', 'source']);

// The text a person could read on a masked personal page.
export function readable(html) {
  const main = html.slice(html.search(/<main\b/), html.indexOf('</main>'));
  const stack = [{ tag: '', safe: false, private: false }];
  let out = '';
  for (const m of main.matchAll(/<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|([^<]+)/g)) {
    const [, close, name, attrs, text] = m;
    const top = stack[stack.length - 1];
    if (text !== undefined) { if (top.safe && !top.private && text.trim()) out += `${top.tag}.${top.cls} <${stack[stack.length - 2]?.tag}.${stack[stack.length - 2]?.cls}> ${text.trim()}\n`; continue; }
    if (!name) continue;
    const tag = name.toLowerCase();
    if (close) { const at = stack.map((s) => s.tag).lastIndexOf(tag); if (at > 0) stack.length = at; continue; }
    const classes = (/\bclass="([^"]*)"/.exec(attrs)?.[1] ?? '').split(/\s+/);
    if (VOID.has(tag) || attrs.endsWith('/')) continue;
    // .sens holds its text hidden behind dots
    const detail = main.includes('detail-page') && tag === 'h1';
    stack.push({ tag, cls: classes.join('.'), safe: top.safe || SAFE_TAGS.has(tag) || classes.some((c) => SAFE_CLASSES.includes(c)), private: top.private || detail || tag === 'select' || classes.some((c) => HIDDEN.includes(c)) || (classes.includes('check') && main.includes('detail-page')) });
  }
  return out;
}
