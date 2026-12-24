// An employer sees this name: Müller becomes mueller, Zoë becomes zoe.
const LETTERS = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', ø: 'o', æ: 'ae', ł: 'l', đ: 'd' };
export const nameSlug = (s) => String(s).normalize('NFC').toLowerCase().replace(/[äöüßøæłđ]/g, (c) => LETTERS[c]).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
