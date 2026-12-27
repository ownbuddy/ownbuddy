// The Bills part of the Expenses write path: add, change, stop and "Mark paid" (saves the bill as an expense and moves it
// to its next date). Each bill has one reminder, on its next date, linked to /expenses/bills/<id>.
import { HttpError, one } from './http.mjs';
import { change as changeBook, addTo, remove as removeReminder, loadBook } from './data/reminders-book.mjs';
import { parseCents, CURRENCY } from './data/money.mjs';
import { newRow } from './data/ledger.mjs';
import { changeBills, newBillId, sameBill, advance, EVERY } from './data/bills.mjs';
import { logWords } from './phone/request.mjs';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const said = (href, msg) => `${href}${href.includes('?') ? '&' : '?'}said=${encodeURIComponent(msg)}`;
const billLink = (id) => `/expenses/bills/${id}`;

export function createBillActs({ dataDir, today, home, cats, priced, ledger, FormError }) {
  const reminders = (fn) => { try { changeBook(dataDir, today(), fn); } catch (err) { console.error(`ownbuddy ui: bill reminder error: ${logWords(err)}`); } };
  function syncBill(b) { // the bill's one reminder, on its next date (none when it is gone)
    const book = loadBook(dataDir);
    const old = book.found && !book.tooBig ? book.open.filter((r) => r.link === billLink(b.id)).map((r) => r.id) : [];
    if (!old.length && (!b.next || b.gone)) return;
    reminders((bk) => { old.forEach((id) => removeReminder(bk, today(), id)); if (b.next && !b.gone) addTo(bk, today(), { what: `Bill: ${b.name}`, due: b.next, module: 'expenses', source: 'bill', link: billLink(b.id) }); });
  }
  function billOf(f, p = '') {
    const name = String(one(f, `${p}name`) ?? '').replace(/[|\r\n]/g, ' ').trim().slice(0, 80);
    const cents = parseCents(one(f, `${p}amount`)); const next = one(f, `${p}next`) ?? '';
    const currency = String(one(f, `${p}currency`) ?? '').toUpperCase(); const every = one(f, `${p}every`);
    if (!name) throw new FormError('Give the bill a name.');
    if (cents === null || cents <= 0) throw new FormError('Type the amount of the bill.');
    if (!DAY.test(next)) throw new FormError('Pick the next date.');
    return { name, cents, currency: CURRENCY.test(currency) ? currency : home(), every: EVERY.some(([k]) => k === every) ? every : 'month', next, category: Object.hasOwn(cats(), one(f, `${p}category`) ?? '') ? one(f, `${p}category`) : '' };
  }

  async function act(path, bverb, billId, f) {
    const now = today();
    let b;
    if (bverb === 'paid') {
      b = changeBills(dataDir, now, (bills) => { const x = bills.find((y) => y.id === billId); if (!x || x.cents === null || !x.next) throw new HttpError(409, 'This bill changed. Please reload the page.'); const was = { ...x }; x.next = advance(x.next, x.every, x.day); x.day = Math.max(was.day || 0, Number(was.next.slice(8))); return { ...x, was }; });
      const r = await priced(newRow({ date: b.was.next <= now ? b.was.next : now, cents: b.cents, currency: b.currency, category: b.category, merchant: b.name, note: 'recurring bill', source: 'bill' }));
      ledger((l) => { l.rows.push(r); });
      syncBill(b);
      return said('/expenses/bills', `Marked ${b.name} paid. Next: ${b.next}.`);
    }
    if (bverb === 'delete') {
      b = changeBills(dataDir, now, (bills) => { const x = bills.find((y) => y.id === billId); if (!x) throw new HttpError(409, 'This bill is gone already.'); bills.splice(bills.indexOf(x), 1); return x; });
      syncBill({ ...b, gone: true });
      return said('/expenses/bills', `Stopped ${b.name}.`);
    }
    const v = billOf(f);
    b = changeBills(dataDir, now, (bills) => {
      if (bverb === 'edit') { const x = bills.find((y) => y.id === billId); if (!x) throw new HttpError(409, 'This bill changed. Please reload the page.'); Object.assign(x, v); return x; }
      if (bills.some((y) => sameBill(y, v))) throw new FormError(`${v.name} is in your list already, with the same amount and date.`);
      const x = { id: newBillId(bills, v.name), ...v }; bills.push(x); return x;
    });
    syncBill(b);
    return said('/expenses/bills', `${bverb ? 'Saved' : 'Added'} ${b.name}. Next: ${b.next}, also in Reminders.`);
  }
  return { act, billOf, syncBill };
}
