// Two small scanners for html.mjs. No imports. Both read their input once, left to right (linear).

// Elements whose text must never carry a mask mark: a span there shows as literal text, is dropped, or
// (textarea) would be saved back into a file.
const NO_MARK_TAGS = new Set(['textarea', 'title', 'option', 'script', 'style', 'text', 'tspan', 'textpath']);

const SPOKEN_ATTR = new Set(['aria-label', 'title', 'placeholder', 'data-label', 'alt']);

// TextContext follows the HTML written so far, one piece at a time, so asking "is the end of the output
// plain element text?" costs nothing and never re-reads old output.
// States: 0 text, 1 reading a tag name after "<", 2 inside a tag, 3 inside a quoted attribute value.
export class TextContext {
  #state = 0;
  #name = '';
  #closing = false;
  #quote = '';
  #slash = false;
  #open = []; // names of no-mark elements still open

  // Where the new look could change a word: element text, or an attribute that is read out or shown.
  #attr = '';
  #gap = true;
  get spoken() { return this.#state === 0 || (this.#state === 3 && SPOKEN_ATTR.has(this.#attr)); }

  get inText() { return this.#state === 0 && this.#open.length === 0; }

  feed(s) {
    let i = 0;
    const n = s.length;
    while (i < n) {
      if (this.#state === 0) {
        const j = s.indexOf('<', i);
        if (j < 0) return;
        this.#state = 1; this.#name = ''; this.#closing = false; this.#slash = false;
        i = j + 1;
        continue;
      }
      const c = s[i++];
      if (this.#state === 1) {
        if (this.#name === '' && !this.#closing && c === '/') this.#closing = true;
        else if (/[A-Za-z]/.test(c) || (this.#name !== '' && /[0-9]/.test(c))) this.#name += c;
        else { this.#state = this.#name === '' ? 0 : 2; i--; } // not a tag at all, or the name ended
      } else if (this.#state === 3) {
        if (c === this.#quote) { this.#state = 2; this.#slash = false; }
      } else if (c === '"' || c === "'") { this.#state = 3; this.#quote = c; }
      else if (c === '>') this.#endTag();
      else {
        this.#slash = c === '/';
        if (/[\w:-]/.test(c)) { this.#attr = this.#gap ? c : this.#attr + c; this.#gap = false; } else this.#gap = true;
      }
    }
  }

  #endTag() {
    this.#state = 0;
    const tag = this.#name.toLowerCase();
    if (!NO_MARK_TAGS.has(tag)) return;
    if (this.#closing) {
      const k = this.#open.lastIndexOf(tag);
      if (k >= 0) this.#open.length = k;
    } else if (!this.#slash) this.#open.push(tag);
  }
}

const TAG = /<(\/?)([A-Za-z][A-Za-z0-9]*)[^>]*>/g;
const MARK_OPEN = /^<(span|div) class="sens(?: sens-b)?">$/;
const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'area', 'base', 'col', 'embed', 'source', 'track', 'wbr']);

// Removes every mask mark from safe HTML in one pass and keeps what was inside. A mark is the two nested
// tags of wrap() (<span class="sens"><span>) or a "sens sens-b" class on a block element.
export function unwrapMarks(markup) {
  if (!markup.includes('sens')) return markup;
  const stack = []; // { name, drop } for each open tag
  let out = '';
  let last = 0;
  TAG.lastIndex = 0;
  let m;
  while ((m = TAG.exec(markup))) {
    const [text, slash, rawName] = m;
    const name = rawName.toLowerCase();
    out += markup.slice(last, m.index);
    last = TAG.lastIndex;
    if (slash) {
      let k = stack.length - 1;
      while (k >= 0 && stack[k].name !== name) k--;
      if (k < 0) { out += text; continue; }
      const { drop } = stack[k];
      stack.length = k;
      if (!drop) out += text;
      continue;
    }
    if (MARK_OPEN.test(text) && markup.startsWith(`<${name}>`, last)) {
      stack.push({ name, drop: true }, { name, drop: true });
      last += name.length + 2;
      TAG.lastIndex = last;
      continue;
    }
    if (!VOID.has(name) && !text.endsWith('/>')) stack.push({ name, drop: false });
    out += text.includes(' sens sens-b"') ? text.replace(' sens sens-b"', '"') : text;
  }
  return out + markup.slice(last);
}
