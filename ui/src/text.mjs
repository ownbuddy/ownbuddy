// Small text helpers shared by the pages.

// plural(1, 'day') -> "1 day"; plural(3, 'day') -> "3 days"; plural(2, 'row has', 'rows have') -> "2 rows have".
// A full stop after a title or label, unless it already ends a sentence.
export const stop = (text) => (/[.!?…]$/.test(text) ? text : `${text}.`);
// Claude's Markdown marks have no place in a text of one line.
export const oneLine = (text) => String(text ?? '').replace(/\*\*|__|`/g, '').replace(/(^|\s)\*(?=\S)|(?<=\S)\*(?=\s|$|[.,:;!?])/g, '$1').replace(/^\s*#{1,6}\s+/, '');
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
