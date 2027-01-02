// Small text helpers shared by the pages.

// plural(1, 'day') -> "1 day"; plural(3, 'day') -> "3 days"; plural(2, 'row has', 'rows have') -> "2 rows have".
// A full stop after a title or label, unless it already ends a sentence.
export const stop = (text) => (/[.!?…]$/.test(text) ? text : `${text}.`);
// Claude's Markdown marks have no place in a text of one line.
export const oneLine = (text) => String(text ?? '').replace(/\*\*|__|`/g, '').replace(/(^|\s)\*(?=\S)|(?<=\S)\*(?=\s|$|[.,:;!?])/g, '$1').replace(/^\s*#{1,6}\s+/, '');
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// A Markdown text without its <!-- comments -->. One that never ends takes the rest with it.
export function withoutComments(text) {
  let out = '';
  let from = 0;
  for (;;) {
    const start = text.indexOf('<!--', from);
    if (start < 0) return out + text.slice(from);
    out += text.slice(from, start);
    const end = text.indexOf('-->', start + 4);
    if (end < 0) return out;
    from = end + 3;
  }
}
