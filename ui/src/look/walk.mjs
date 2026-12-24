// Walks a page the app drew, one tag and one piece of text at a time. Used to show new names (phrases.mjs) and by the test
// that looks for old ones. The input is the app's own HTML: well formed, and every value in it escaped.
const TOKEN = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const ATTR = /([^\s=/>"']+)="([^"]*)"/g;
// Never looked into: code, what the person can edit, and text written by the person or by Claude.
const RAW_TAGS = new Set(['script', 'style', 'textarea', 'pre', 'code']);
const OWN_WORDS = new Set(['report', 'cv-preview', 'private', 'sens', 'md', 'you-asked', 'msg-draft', 'project-preview', 'pitch-role', 'msg-body', 'assistant-msg']);

export const attrsOf = (text) => Object.fromEntries([...String(text).matchAll(ATTR)].map((m) => [m[1], m[2]]));
const isOwn = (tag, a) => RAW_TAGS.has(tag) || (a.class ?? '').split(/\s+/).some((c) => OWN_WORDS.has(c));

// text(piece, stack) and tag(whole, name, attrs, stack) may give back a new piece; null or undefined keeps the old one.
// stack is the open elements, outermost first, each { tag, attrs }. Pieces inside the person's own words are not offered.
export function walk(page, { text, tag }) {
  const s = String(page);
  const stack = [];
  let own = 0;
  let out = '';
  let from = 0;
  const say = (piece) => (piece && !own && text ? text(piece, stack) ?? piece : piece);
  for (const m of s.matchAll(TOKEN)) {
    out += say(s.slice(from, m.index));
    from = m.index + m[0].length;
    const name = m[2]?.toLowerCase();
    if (!name) { out += m[0]; continue; }
    if (m[1]) {
      const at = stack.findLastIndex((e) => e.tag === name);
      if (at >= 0) for (const gone of stack.splice(at)) if (gone.own) own -= 1;
      out += m[0];
      continue;
    }
    const attrs = attrsOf(m[3]);
    const protects = isOwn(name, attrs);
    out += !own && !protects && tag ? tag(m[0], name, attrs, stack) ?? m[0] : m[0];
    if (!VOID.has(name) && !m[3].trimEnd().endsWith('/')) {
      stack.push({ tag: name, attrs, own: protects });
      if (protects) own += 1;
    }
  }
  return out + say(s.slice(from));
}

export const SPOKEN = ['aria-label', 'title', 'placeholder', 'data-label', 'alt'];
