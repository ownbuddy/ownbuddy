// The Money owed part of the Expenses write path: I lent or borrowed, split a bill (my share becomes an expense, the
// others' shares are owed), record a payment (part or settle up), Remind me, and a friendly message drafted by Claude.
// A name that is not in Friends & family yet is added there. Balances are never stored: owed.csv holds events only.
import { HttpError, one } from './http.mjs';
import { change as changeBook, addTo } from './data/reminders-book.mjs';
import { addDays } from './dates.mjs';
import { parseCents, CURRENCY, categoryFor } from './data/money.mjs';
import { newRow } from './data/ledger.mjs';
import { addOwed, loadOwed, balances, splitBill, HOWS_PAID } from './data/owed.mjs';
import { changePeople, loadPeopleBook, addPerson, findPerson, PERSON_ID } from './data/people-book.mjs';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const said = (href, msg) => `${href}${href.includes('?') ? '&' : '?'}said=${encodeURIComponent(msg)}`;
// way -> [direction, kind]
export const WAY = Object.freeze({ lent: ['they_owe', 'lend'], borrowed: ['i_owe', 'borrow'], 'paid-them': ['they_owe', 'payment'], 'paid-me': ['i_owe', 'payment'], 'split-they': ['they_owe', 'split'], 'split-me': ['i_owe', 'split'] });
const isId = (s) => new RegExp(`^${PERSON_ID}$`).test(String(s ?? ''));

export function createOwedActs({ dataDir, today, home, cats, priced, ledger, FormError }) {
  // The people id of a chosen id or a typed name; a new name is added to Friends & family. Returns [id, name].
  function personOf(id, name) {
    if (id && isId(id)) { const p = loadPeopleBook(dataDir).rows.find((r) => r.id === id); if (p) return [p.id, p.name]; }
    const n = String(name ?? '').replace(/[|\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!n) throw new FormError('Pick a person or type a name.');
    try {
      return changePeople(dataDir, (book) => {
        const have = book.rows.find((r) => r.name.toLowerCase() === n.toLowerCase());
        if (have) return [have.id, have.name];
        const nid = addPerson(book, { name: n, relation: 'Friend', birthday: '', keep: 'none', phone: '', notes: '' });
        return [nid, findPerson(book, nid).name];
      });
    } catch (err) { if (/too big|odd columns/.test(err.message)) throw new FormError('people.md cannot be changed here, so pick someone already in the list.'); throw err; }
  }
  const amountOf = (v, what = 'the amount') => { const c = parseCents(v); if (c === null || c <= 0) throw new FormError(`Type ${what}, for example 20.00.`); return c; };
  const dayOf = (v) => { const d = v || today(); if (!DAY.test(d) || d > today()) throw new FormError('The date must be today or earlier.'); return d; };
  const curOf = (v) => { const c = String(v ?? '').toUpperCase() || home(); if (!CURRENCY.test(c)) throw new FormError('Pick a currency.'); return c; };

  // One owed line from checked values: { id, name, way, cents, currency, date, note }.
  function oweLine(v) {
    if (!Object.hasOwn(WAY, v.way)) throw new FormError('Pick what happened.');
    const [person, name] = personOf(v.id, v.name);
    const [direction, kind] = WAY[v.way];
    return { row: { date: dayOf(v.date), person, cents: amountOf(v.amount), currency: curOf(v.currency), direction, kind, note: String(v.note ?? '').slice(0, 200), how: v.how ?? '' }, name };
  }
  const describe = ({ row, name }) => `${{ lend: row.direction === 'they_owe' ? `${name} owes you` : `you owe ${name}`, borrow: `you owe ${name}`, split: row.direction === 'they_owe' ? `${name} owes you` : `you owe ${name}`, payment: row.direction === 'they_owe' ? `you paid ${name}` : `${name} paid you` }[row.kind]} ${(row.cents / 100).toFixed(2)} ${row.currency}`;

  async function act(path, verb, id, f) {
    if (path === '/expenses/owed/new') {
      const l = oweLine({ id: one(f, 'person'), name: one(f, 'name'), way: one(f, 'way'), amount: one(f, 'amount'), currency: one(f, 'currency'), date: one(f, 'date'), note: one(f, 'note') });
      addOwed(dataDir, [l.row]);
      return said(`/expenses/owed/${l.row.person}`, `Saved: ${describe(l)}.`);
    }
    if (path === '/expenses/owed/split') {
      const cents = amountOf(one(f, 'amount'), 'the bill'); const currency = curOf(one(f, 'currency')); const date = dayOf(one(f, 'date'));
      const merchant = String(one(f, 'merchant') ?? '').trim().slice(0, 120);
      if (!merchant) throw new FormError('Say what the bill was for.');
      const slots = [1, 2, 3, 4].filter((i) => one(f, `p${i}`));
      if (!slots.length) throw new FormError('Pick at least one other person.');
      const how = one(f, 'how');
      const raw = [0, ...slots].map((i) => one(f, `s${i}`));
      const parts = how === 'percent' ? raw.map((x) => { const c = parseCents(x); return c === null ? -1 : c; }) : how === 'exact' ? raw.map((x) => parseCents(x) ?? -1) : [];
      let shares;
      try { shares = splitBill(cents, how, slots.length + 1, parts); } catch (err) { throw new FormError(err.message); }
      const people = slots.map((i) => personOf(one(f, `p${i}`) === 'new' ? '' : one(f, `p${i}`), one(f, `n${i}`)));
      const payer = one(f, 'payer') === '1' ? people[0][0] : 'me';
      const c = cats(); const key = Object.hasOwn(c, one(f, 'category') ?? '') ? one(f, 'category') : categoryFor(c, merchant);
      const mine = await priced(newRow({ date, cents: shares[0], currency, category: key, merchant, note: `my share of ${(cents / 100).toFixed(2)} ${currency}`, source: 'split' }));
      const owe = payer === 'me'
        ? people.map(([pid], i) => ({ date, person: pid, cents: shares[i + 1], currency, direction: 'they_owe', kind: 'split', note: merchant, how: '' })).filter((r) => r.cents > 0)
        : [{ date, person: payer, cents: shares[0], currency, direction: 'i_owe', kind: 'split', note: merchant, how: '' }].filter((r) => r.cents > 0);
      ledger((l) => { l.rows.push(mine); });
      if (owe.length) addOwed(dataDir, owe);
      return said('/expenses/owed', `Split ${merchant}: your share ${(shares[0] / 100).toFixed(2)} ${currency} is saved as an expense${owe.length ? `, and ${owe.length === 1 ? 'one share is' : `${owe.length} shares are`} in Money owed` : ''}.`);
    }
    const open = balances(loadOwed(dataDir)).get(id);
    if (verb === 'pay') {
      const currency = curOf(one(f, 'currency'));
      const bal = open?.get(currency);
      if (!bal) throw new HttpError(409, 'Nothing is open in this currency. Please reload the page.');
      const cents = one(f, 'settle') === '1' ? Math.abs(bal) : amountOf(one(f, 'amount'));
      if (cents > Math.abs(bal)) throw new FormError(`That is more than the open ${(Math.abs(bal) / 100).toFixed(2)} ${currency}.`);
      const how = HOWS_PAID.some(([k]) => k === one(f, 'how')) ? one(f, 'how') : 'other';
      const [pid, name] = personOf(id, '');
      const row = { date: dayOf(one(f, 'date')), person: pid, cents, currency, direction: bal > 0 ? 'i_owe' : 'they_owe', kind: 'payment', note: '', how };
      addOwed(dataDir, [row]);
      const left = Math.abs(bal) - cents;
      return said(`/expenses/owed/${pid}`, `Saved: ${describe({ row, name })}. ${left ? `${(left / 100).toFixed(2)} ${currency} is still open.` : 'All square in this currency.'}`);
    }
    if (verb === 'remind') {
      const bal = open ? [...open].filter(([, v]) => v > 0) : [];
      if (!bal.length) throw new HttpError(409, 'Nobody owes you here. Please reload the page.');
      const [pid, name] = personOf(id, '');
      const link = `/expenses/owed/${pid}`;
      const had = changeBook(dataDir, today(), (book) => {
        if (book.open.some((r) => r.link === link && r.status === 'open')) return true;
        addTo(book, today(), { what: `Ask ${name} about the ${bal.map(([c, v]) => `${(v / 100).toFixed(2)} ${c}`).join(' and ')} they owe`, due: addDays(today(), 3), module: 'expenses', source: 'money owed', link });
        return false;
      });
      return said('/expenses/owed', had ? `Nothing was saved: a reminder to ask ${name} is already open.` : `Added a reminder in 3 days to ask ${name}.`);
    }
    throw new HttpError(404, 'Not found');
  }
  return { act, oweLine, describe, personOf };
}
