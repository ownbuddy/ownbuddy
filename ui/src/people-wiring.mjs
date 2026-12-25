// The Friends & family tab's write path and pages. Plain forms, so everything works without JavaScript.
// POST /people/new adds a person; /people/<edit|delete|log|gift|snooze>/<id> changes one; /people/ask starts Claude on the
// Ask box; /people/<save|skip|answer|ideas>/<run id> keeps, drops, answers or picks from Claude's result.
// A birthday can get a yearly reminder 3 days before (Link = /people/<id>); Delete removes it too.
// Same guards as the other write routes: origin check, double submit CSRF token, form body only.
import { underHeader, wasDeleted } from './pages/you-asked.mjs';
import { join } from 'node:path';
import { HttpError, checkOrigin, checkToken, checkContentType, readForm, redirect303, one, askText } from './http.mjs';
import { RUN_ID } from './routes.mjs';
import { isOn } from './modules.mjs';
import { addDays, nextBirthday } from './dates.mjs';
import { change as changeBook, addTo, remove as removeReminder, loadBook } from './data/reminders-book.mjs';
import { changePeople, loadPeopleBook, checkPerson, addPerson, editPerson, findPerson, addToTimeline, removeTimeline, parseGifts, giftsCell, birthdayParts, PERSON_ID, HOWS, KEEPS, RELATIONS } from './data/people-book.mjs';
import { cellText } from './data/table-write.mjs';
import { addFillForm } from './data/fill-forms.mjs';
import { createDecisions } from './tasks/tasks.mjs';
import { createAiReady } from './run/ai-ready.mjs';
import { withAnswer } from './pages/ask-back.mjs';
import { offPage } from './pages/module-off.mjs';
import { html } from './html.mjs';
import { notice } from './components.mjs';
import { render as renderList, renderBirthdays } from './pages/people.mjs';
import { renderNew, renderPerson, renderEdit, renderDelete, renderLog, renderGifts, personLink } from './pages/person.mjs';
import { renderAsk, readResult } from './pages/people-claude.mjs';
import { aiOfRun } from './ai-words.mjs';
import { AiChanged, checkNamed, changedPage } from './pages/named-ai.mjs';

addFillForm('person-add', {
  module: 'people', thing: 'a person to remember (friend, family or work)', href: () => '/people/new',
  fields: {
    name: { label: 'full name', max: 80 },
    relation: { label: 'relation', options: RELATIONS },
    birthday: { label: 'birthday as day and month, like 5 March, with the year only when said' , max: 40 },
    keep: { label: 'how often to keep in touch', options: KEEPS.map(([k]) => k) },
    phone: { label: 'phone number', max: 40 },
    notes: { label: 'short notes about them', max: 1000 },
  },
});

export const PEOPLE_POST = new RegExp(`^/people/(?:new|ask|(edit|delete|log|gift|snooze)/(${PERSON_ID})|(save|skip|answer|ideas)/(${RUN_ID}))$`);
const GET_RUN = new RegExp(`^/people/ask/(${RUN_ID})$`);
const GET_ONE = new RegExp(`^/people/(${PERSON_ID})(?:/(edit|delete|log|gifts))?$`);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const said = (href, msg) => `${href}${href.includes('?') ? '&' : '?'}said=${encodeURIComponent(msg)}`;
class FormError extends Error {}

export function createPeopleWiring({ dataDir, getRuns, today, modules, claudePath, claudeReady }) {
  const ready = createAiReady({ dataDir, getRuns, claudePath, claudeReady });
  const decisions = createDecisions(join(dataDir, 'ui-state'));
  const people = (fn) => {
    try { return changePeople(dataDir, fn); } catch (err) {
      if (err.message === 'not found') throw new HttpError(404, 'This person is not there any more. Please reload the page.');
      if (err.message === 'too big') throw new HttpError(409, 'people.md is too big to change here (over 5 MB).');
      if (err.message === 'odd columns') throw new HttpError(409, 'people.md has columns the app does not know, so it is not changed here. Ask Claude with the people skill instead.');
      throw err;
    }
  };
  const reminders = (fn) => { try { changeBook(dataDir, today(), fn); return true; } catch (err) { console.error(`ownbuddy ui: people reminder error: ${err && err.message}`); return false; } };

  // The yearly birthday reminder of one person: removed, then added again before = days before (null: none).
  function syncBirthday(id, name, birthday, before) {
    const b = loadBook(dataDir);
    const old = b.found && !b.tooBig ? b.open.filter((r) => r.link === personLink(id)).map((r) => r.id) : [];
    const next = birthday ? nextBirthday(birthday, today()) : null;
    if (!old.length && (before === null || !next)) return '';
    const ok = reminders((book) => {
      old.forEach((rid) => removeReminder(book, today(), rid));
      if (before !== null && next) {
        const due = addDays(next.date, -before) < today() ? today() : addDays(next.date, -before);
        addTo(book, today(), { what: `Birthday: ${name} on ${birthday.replace(/\s\d{4}$/, '')}`, due, repeat: 'yearly', module: 'people', source: 'birthday', link: personLink(id) });
      }
    });
    return before !== null && next ? (ok ? ` A yearly reminder ${before ? `${before} days before` : 'on the day'} was added.` : ' The reminder could not be added.') : '';
  }

  const valuesOf = (f) => ({ name: one(f, 'name') ?? '', relation: one(f, 'relation') ?? '', day: one(f, 'day') ?? '', month: one(f, 'month') ?? '', year: one(f, 'year') ?? '', keep: one(f, 'keep') ?? '', phone: one(f, 'phone') ?? '', notes: one(f, 'notes') ?? '', remind: one(f, 'remind') === '1' });
  const peopleList = () => loadPeopleBook(dataDir).rows.map((p) => ({ id: p.id, name: p.name, relation: p.relation, birthday: p.birthday, notes: p.notes.slice(0, 200) }));
  const startAsk = (fields, params, from, close) => { // close() ends the older task, only once the new run is there. from: { after: id } for an answer to Claude's question
    checkNamed(getRuns(), fields, 'people-ask', params, { from, back: params.person ? `/people/${params.person}` : '/people' });
    if (!ready('people-ask', params, from)) return `${params.person ? `/people/${params.person}` : '/people'}?ask=claude#ask`;
    const s = getRuns().start('people-ask', { ...params, people: peopleList() }, from);
    if (!s.ok) throw new HttpError(400, s.error);
    close?.();
    return `/people/ask/${s.run.id}`;
  };
  const claimRun = (id) => {
    const run = getRuns().get(id);
    if (!run || run.kind !== 'people-ask' || run.status !== 'done') throw new HttpError(404, 'This answer is not known.');
    if (decisions.all()[id]) throw new HttpError(409, 'This answer was saved or cancelled already.');
    const r = readResult(getRuns(), id);
    if (!r) throw new HttpError(409, 'This answer could not be read. Please ask again.');
    return { run, r };
  };

  // Saves Claude's change, or the changed form of it. Returns the page to go to.
  function saveChange(id, ch, f) {
    const changed = f.get('changed') === '1';
    const pick = (k, v) => (changed ? cellText(one(f, k), k === 'note' ? 500 : 120) : v);
    const v = { relation: pick('relation', ch.relation), birthday: pick('birthday', ch.birthday), keep: pick('keep', ch.keep), gift: pick('gift', ch.gift).replace(/;/g, ','), note: pick('note', ch.note) };
    if (v.birthday && !birthdayParts(v.birthday)) throw new FormError(`Birthday “${v.birthday}” is not a real date.`);
    if (v.relation && !RELATIONS.includes(v.relation)) v.relation = '';
    if (v.keep && !KEEPS.some(([k]) => k === v.keep)) v.keep = '';
    const remind = changed ? one(f, 'remind') : '3';
    const before = remind === 'none' ? null : [0, 3, 7].includes(Number(remind)) ? Number(remind) : 3;
    let log = ch.log;
    if (log && changed) log = { how: HOWS.includes(one(f, 'how')) ? one(f, 'how') : log.how, date: DAY.test(one(f, 'date') ?? '') ? one(f, 'date') : log.date, text: cellText(one(f, 'logtext'), 300) };
    const name = ch.person ? '' : (changed ? cellText(one(f, 'name'), 80) : ch.name);
    decisions.set(id, 'applied'); // first, so a second click cannot save it twice
    let pid; let who;
    try {
      [pid, who] = people((book) => {
        let p = ch.person ? findPerson(book, ch.person) : null;
        if (ch.person && !p) throw new Error('not found');
        if (!p) {
          if (!name) throw new FormError('Add a name.');
          p = book.rows.find((r) => r.name.toLowerCase() === name.toLowerCase()) ?? findPerson(book, addPerson(book, { name, relation: v.relation || 'Friend', birthday: '', keep: 'none', phone: '', notes: '' }));
        }
        if (v.relation) p.relation = v.relation;
        if (v.birthday) p.birthday = v.birthday;
        if (v.keep) p.keep = v.keep;
        if (v.note) p.notes = cellText(p.notes ? `${p.notes} ${v.note}` : v.note, 1000);
        if (v.gift && !parseGifts(p.gifts).some((g) => g.text.toLowerCase() === v.gift.toLowerCase())) p.gifts = giftsCell([...parseGifts(p.gifts), { text: v.gift, given: '' }]);
        if (log) { const d = log.date && log.date <= today() ? log.date : today(); if (!p.last || d > p.last) p.last = d; p.snoozed = ''; log = { ...log, date: d }; }
        return [p.id, p];
      });
    } catch (err) { decisions.set(id, ''); throw err; }
    if (log) addToTimeline(dataDir, pid, who.name, log);
    const rem = v.birthday ? syncBirthday(pid, who.name, who.birthday, before) : '';
    const bits = [v.birthday && `birthday ${v.birthday}`, v.gift && `gift idea “${v.gift}”`, log && `${log.how} on ${log.date}`, v.note && 'a note'].filter(Boolean);
    return said(`/people/${pid}`, `Saved ${who.name}${bits.length ? `: ${bits.join(', ')}` : ''}.${rem}`);
  }

  async function act(req, path, csrf) {
    checkOrigin(req.headers, req.socket.localPort);
    checkContentType(req.headers);
    const f = await readForm(req);
    checkToken(req.headers, f, csrf);
    req.lastForm = f; // a refused form shows again with what was typed
    const m = PEOPLE_POST.exec(path);
    if (path === '/people/new') {
      const v = valuesOf(f);
      let id; let p;
      people((book) => {
        try { p = checkPerson(v, book); } catch (err) { throw new FormError(err.message); }
        id = addPerson(book, p);
      });
      const rem = p.birthday ? syncBirthday(id, p.name, p.birthday, v.remind ? 3 : null) : '';
      return said(`/people/${id}`, `Added ${p.name}.${rem}`);
    }
    if (path === '/people/ask') {
      const text = askText(f).slice(0, 1000);
      const person = new RegExp(`^${PERSON_ID}$`).test(one(f, 'person') ?? '') ? one(f, 'person') : '';
      if (!text) return `${person ? `/people/${person}` : '/people'}?ask=empty#ask`;
      return startAsk(f, { text, ...(person ? { person } : {}) });
    }
    const [, verb, pid, rverb, rid] = m;
    if (verb) {
      const now = today();
      if (verb === 'edit') {
        const v = valuesOf(f);
        let p;
        people((book) => {
          if (!findPerson(book, pid)) throw new Error('not found');
          try { p = checkPerson(v, book, pid); } catch (err) { throw new FormError(err.message); }
          editPerson(book, pid, p);
        });
        const rem = syncBirthday(pid, p.name, p.birthday, v.remind && p.birthday ? 3 : null);
        return said(`/people/${pid}`, `Saved ${p.name}.${rem}`);
      }
      if (verb === 'delete') {
        const name = people((book) => { const p = findPerson(book, pid); if (!p) throw new Error('not found'); book.rows = book.rows.filter((r) => r !== p); return p.name; });
        removeTimeline(dataDir, pid);
        syncBirthday(pid, name, '', null);
        return said('/people', `Deleted ${name}.`);
      }
      if (verb === 'log') {
        const date = one(f, 'date') ?? ''; const how = one(f, 'how') ?? '';
        if (!DAY.test(date) || date > now) throw new FormError('The date must be today or earlier.');
        if (!HOWS.includes(how)) throw new FormError('Pick how: call, message or met.');
        const p = people((book) => { const x = findPerson(book, pid); if (!x) throw new Error('not found'); if (!x.last || date > x.last) x.last = date; x.snoozed = ''; return x; });
        addToTimeline(dataDir, pid, p.name, { date, how, text: one(f, 'text') ?? '' });
        return said(`/people/${pid}`, `Logged: ${how} with ${p.name} on ${date}.`);
      }
      if (verb === 'snooze') {
        const p = people((book) => { const x = findPerson(book, pid); if (!x) throw new Error('not found'); x.snoozed = addDays(now, 7); return x; });
        return said('/people', `Snoozed ${p.name} for a week.`);
      }
      // gift: add, given or remove
      const op = one(f, 'op');
      const i = Number(one(f, 'i'));
      people((book) => {
        const x = findPerson(book, pid);
        if (!x) throw new Error('not found');
        const g = parseGifts(x.gifts);
        if (op === 'add') { const t = cellText(one(f, 'text'), 120).replace(/;/g, ','); if (!t) throw new FormError('Type the gift idea first.'); g.push({ text: t, given: '' }); } else if (!Number.isInteger(i) || !g[i]) throw new HttpError(409, 'This gift idea changed. Please reload the page.');
        else if (op === 'given') g[i].given = now;
        else if (op === 'remove') g.splice(i, 1);
        else throw new HttpError(400, 'Unknown change.');
        x.gifts = giftsCell(g);
      });
      return `/people/${pid}/gifts`;
    }
    // Claude's result
    if (rverb === 'skip') { claimRun(rid); decisions.set(rid, 'skipped'); return said('/people', 'Nothing was saved.'); }
    const { run, r } = claimRun(rid);
    if (rverb === 'answer') {
      if (!r.ask) throw new HttpError(409, 'There is no question to answer.');
      const answer = String(one(f, 'answer') ?? '').trim();
      if (!answer) return `/people/ask/${rid}`;
      if ((run.params?.asked ?? 0) >= 3) throw new HttpError(409, `${aiOfRun(run).Name} asked three times already. Please add it by hand.`);
      return startAsk(f, { text: withAnswer(run.params?.text, r.ask, answer), ...(run.params?.person ? { person: run.params.person } : {}), asked: (run.params?.asked ?? 0) + 1 }, { after: rid }, () => decisions.set(rid, 'answered'));
    }
    if (rverb === 'ideas') {
      if (!r.ideas || !r.person) throw new HttpError(409, 'There are no ideas to save.');
      const picked = f.getAll('idea').map(Number).filter((n) => Number.isInteger(n) && r.ideas[n]).map((n) => r.ideas[n]);
      if (!picked.length) return `/people/ask/${rid}`;
      decisions.set(rid, 'applied');
      const p = people((book) => { const x = findPerson(book, r.person); if (!x) throw new Error('not found'); const have = parseGifts(x.gifts); x.gifts = giftsCell([...have, ...picked.filter((t) => !have.some((g) => g.text.toLowerCase() === t.toLowerCase())).map((t) => ({ text: t, given: '' }))]); return x; });
      return said(`/people/${p.id}/gifts`, `Saved ${picked.length} gift idea${picked.length === 1 ? '' : 's'} for ${p.name}.`);
    }
    if (!r.change) throw new HttpError(409, 'There is nothing to save.');
    return saveChange(rid, r.change, f);
  }

  // Answers the request when it is a Friends & family write; returns false otherwise.
  async function handle(req, res, path, { csrf, headers, send, page }) {
    if (req.method !== 'POST' || !PEOPLE_POST.test(path)) return false;
    if (!isOn(modules(), 'people')) { page(200, offPage('people')); return true; }
    let f = null;
    try {
      return redirect303(res, await act(req, path, csrf), headers) ?? true;
    } catch (err) {
      if (err instanceof AiChanged) { page(409, changedPage(csrf, path, err)); return true; }
      if (err instanceof FormError) { f = err.message; } else if (err instanceof HttpError) { send(err.status, 'text/plain; charset=utf-8', err.message); return true; } else {
        console.error(`ownbuddy ui: people error: ${err && err.message}`);
        send(500, 'text/plain; charset=utf-8', 'Server error');
        return true;
      }
    }
    // A form problem: the same form again with the message (the typed values are read again from the last body).
    const m = PEOPLE_POST.exec(path);
    const ctx = { dataDir, today: today(), csrf, query: new URLSearchParams(), params: { id: m?.[2] ?? '' }, runs: getRuns() };
    const v = req.lastForm ? valuesOf(req.lastForm) : {};
    page(400, path === '/people/new' ? renderNew(ctx, { v, error: f }) : m?.[1] === 'edit' ? renderEdit(ctx, { v, error: f }) : m?.[1] === 'log' ? renderLog(ctx, { v: { date: req.lastForm?.get('date'), how: req.lastForm?.get('how'), text: req.lastForm?.get('text') }, error: f }) : m?.[1] === 'gift' ? renderGifts(ctx, { error: f }) : { status: 400, title: 'Please check', body: html`${notice(f, 'danger')}<p><a href="${m?.[4] ? `/people/ask/${m[4]}?change=1` : '/people'}">Go back</a></p>` });
    return true;
  }

  function route(path) {
    if (path === '/people') return { render: renderList, params: {} };
    if (path === '/people/new') return { render: renderNew, params: {} };
    if (path === '/people/birthdays') return { render: renderBirthdays, params: {} };
    const r = GET_RUN.exec(path);
    if (r) return { render: (ctx) => {
      const people = loadPeopleBook(dataDir).rows;
      const who = getRuns().get(r[1])?.params?.person;
      const gone = who && !people.some((p) => p.id === who);
      return underHeader(renderAsk(ctx, { decided: !!decisions.all()[r[1]], people }), gone ? wasDeleted('person') : '');
    }, params: { runId: r[1] } };
    const o = GET_ONE.exec(path);
    if (!o || ['new', 'ask', 'birthdays'].includes(o[1])) return null;
    const pages = { edit: renderEdit, delete: renderDelete, log: renderLog, gifts: renderGifts };
    return { render: o[2] ? pages[o[2]] : renderPerson, params: { id: o[1] } };
  }

  return { handle, route, decisions };
}
