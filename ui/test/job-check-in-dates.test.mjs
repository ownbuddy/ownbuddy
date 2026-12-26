// The job page's check-in date is the follow-up script's, as on the Check-ins page, in both looks.
// All data is made up, in temporary folders.
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { copyJobSearch } from './reach-world.mjs';

const TODAY = '2026-12-26';
const LOOKS = ['classic', 'route'];
const NUM_HEAD = '| appNum | date | channel | contact | notes |\n|---|---|---|---|---|\n';

const tracker = (rows) => `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n${rows.map(([num, date, status, company = 'Example Co', notes = 'hello']) => `| ${num} | ${date} | ${company} | Baker | 4.2/5 | ${status} | ❌ | | ${notes} |`).join('\n')}\n`;
const entry = (over = {}) => ({ num: 1, company: 'Example Co', role: 'Baker', status: 'Applied', urgency: 'waiting', nextFollowupDate: '2027-01-03', daysUntilNext: null, daysSinceApplication: 5, followupCount: 0, appliedDate: '2026-12-21', ...over });
const answer = (entries, more = {}) => ({ ok: true, data: { followupsEnabled: true, entries, ...more } });
const textOf = (markup) => markup.replace(/[\uFDD0\uFDD1]/g, '').replace(/<span class="visually-hidden">[\s\S]*?<\/span>/g, '').replace(/<(form|select|nav)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').replace(/ ([.,;:])/g, '$1');

// The parts of the job page that can show the date.
function parts(look, body) {
  const clean = body.replace(/[\uFDD0\uFDD1]/g, '');
  const section = (look === 'route' ? /<h2>Check-ins<\/h2>[\s\S]*?All check-ins/ : /Follow-ups<\/summary>[\s\S]*?<\/details>/).exec(clean)?.[0] ?? '';
  const header = (look === 'route' ? /<p class="rf-links">[\s\S]*?<\/p>/ : /<dt>Next date<\/dt>[\s\S]*?<\/dd>/).exec(clean)[0];
  return { body: clean, section, header: textOf(header), text: textOf(section), page: textOf(clean) };
}

// One job page with a made-up script answer. read: the script's answer, or 'throws'.
async function open(look, { rows = [[1, '2026-12-21', 'Applied']], followUps = '# Follow-ups\n', read = answer([entry()]), events } = {}) {
  const t = makeTemp();
  writeFiles(t.dataDir, {
    'career/data/applications.md': tracker(rows),
    ...(followUps === null ? {} : { 'career/data/follow-ups.md': followUps }),
    ...(events ? { 'ui-state/calendar.json': JSON.stringify({ version: 1, events }) } : {}),
  });
  let asked = 0;
  const scriptReads = {
    followupCadence: async () => { asked += 1; if (read === 'throws') throw new Error('secret script words'); return read; },
    companyHistory: async () => ({ ok: false, message: 'none' }), keywordMatch: async () => ({ ok: false, message: 'none' }), clear() {},
  };
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir, today: TODAY, look, scriptReads });
  try {
    const res = await get(app.port, '/career/applications/1');
    assert.equal(res.status, 200);
    return { ...parts(look, res.body), asked };
  } finally { await app.close(); t.cleanup(); }
}

const CARD = /A (check-in|follow-up) is due/;
const SEED = /Set a first check-in date/;
const planned = { classic: 'No follow-up is planned for this status.', route: 'No check-in is planned for this status.' };
const unavailable = { classic: 'The follow-up date is not available right now.', route: 'The check-in date is not available right now.' };

// No state but "date" shows a date in the header, a due card or a calendar link.
function noDate(look, page) {
  assert.doesNotMatch(page.header, /January|2027-01|follow-up,|check-in,|Check-in due/i, page.header);
  if (look === 'classic') assert.match(page.header, /None planned/);
  assert.doesNotMatch(page.page, CARD);
  assert.doesNotMatch(page.body, /calendar\?what=checkin/);
  assert.doesNotMatch(page.text, /Next (check-in|follow-up):/);
}

for (const look of LOOKS) {
  const route = look === 'route';

  test(`${look}: the script's date is in the header, the section and the calendar line, asked once`, async () => {
    const saved = { uid: 'u', kind: 'checkin', num: 1, company: 'Example Co', key: 'cycle 0', place: '', saved: { on: '2026-12-24', seq: 1, stamp: '20261224T100000Z', print: 'p', date: '2027-01-03', time: '', round: '', place: '', minutes: null, private: false } };
    const page = await open(look, { events: [saved] });
    assert.ok(page.header.includes(route ? 'Next: check-in, 3 January 2027' : '2027-01-03 follow-up'), page.header);
    assert.ok(page.text.includes(route ? 'Next check-in: 3 January 2027. Last contact: 21 December.' : 'Next follow-up: 2027-01-03 (by the rule). Last contact: 2026-12-21.'), page.text);
    assert.match(page.section, /calendar\?what=checkin"/);
    assert.doesNotMatch(page.page, CARD, 'not due');
    assert.doesNotMatch(page.body, SEED);
    assert.equal(page.asked, 1);
  });

  test(`${look}: a picked date, and the newest logged check-in as last contact`, async () => {
    const followUps = `${NUM_HEAD}| 1 | 2026-12-22 | email | | |\n| 1 | 2026-12-24 | email | | |\n\n- next #1 2027-01-03 (set 2026-12-25)\n`;
    const page = await open(look, { followUps, read: answer([entry({ nextOverride: '2027-01-03' })]) });
    assert.ok(page.text.includes(route ? 'Next check-in: 3 January 2027, the date you picked. Last contact: 24 December.' : 'Next follow-up: 2027-01-03 (pinned date). Last contact: 2026-12-24.'), page.text);
  });

  test(`${look}: due, the card says it was due, or is due by a later date`, async () => {
    const past = await open(look, { read: answer([entry({ urgency: 'overdue', nextFollowupDate: '2026-12-23' })]) });
    assert.ok(past.page.includes(route ? 'It was due on 23 December.' : 'It was due on 2026-12-23.'), past.page);
    if (route) assert.match(past.header, /Check-in due since 23 December/);
    const today = await open(look, { read: answer([entry({ urgency: 'urgent', nextFollowupDate: TODAY })]) });
    assert.ok(today.page.includes(route ? 'It was due on 26 December.' : `It was due on ${TODAY}.`), today.page);
    const later = await open(look, { read: answer([entry({ urgency: 'urgent' })]) });
    assert.ok(later.page.includes(route ? 'It is due by 3 January 2027.' : 'It is due by 2027-01-03.'), later.page);
    assert.match(later.page, CARD);
  });

  test(`${look}: an ended, evaluated or offer job has no check-in and the script is not asked`, async () => {
    for (const status of ['Evaluated', 'Offer', 'Rejected']) {
      const page = await open(look, { rows: [[1, '2026-12-21', status]] });
      assert.ok(page.text.includes(planned[look]), `${status}: ${page.text}`);
      noDate(look, page);
      assert.equal(page.asked, 0, status);
    }
  });

  test(`${look}: a date picked on an Offer keeps its forms and says why it is not used`, async () => {
    const page = await open(look, { rows: [[1, '2026-12-21', 'Offer']], followUps: '- next #1 2027-01-03 (set 2026-12-25)\n' });
    const words = route ? 'The date you picked, 3 January 2027, is not used: no check-in is planned for this status.'
      : 'Pinned date: 2027-01-03 (not used: no check-in is planned for this status).';
    assert.ok(page.text.includes(words), page.text);
    if (route) assert.match(page.body, /action="\/career\/do\/followup-snooze"|name="date"/);
  });

  test(`${look}: follow-ups.md over 5 MB shows the note and no date`, async () => {
    const page = await open(look, { followUps: 'x'.repeat(5 * 1024 * 1024 + 1) });
    assert.match(page.text, /too big to show/);
    noDate(look, page);
    assert.equal(page.asked, 0);
  });

  test(`${look}: when the script cannot answer the date is not available, asked once, its words not shown`, async () => {
    const old = { uid: 'u', kind: 'checkin', num: 1, company: 'Example Co', key: 'cycle 0', place: '', saved: { on: '2026-12-24', seq: 1, stamp: '20261224T100000Z', print: 'p', date: '2027-01-04', time: '', round: '', place: '', minutes: null, private: false } };
    for (const read of ['throws', { ok: false, message: 'secret script words' }, { ok: true, data: { followupsEnabled: true, error: 'secret script words' } }]) {
      const page = await open(look, { read, events: [old], followUps: '- next #1 2027-01-03 (set 2026-12-25)\n' });
      assert.ok(page.text.includes(unavailable[look]), page.text);
      noDate(look, page);
      assert.doesNotMatch(page.page, /secret script words|may still have a/);
      assert.doesNotMatch(page.body, SEED);
      assert.ok(route ? !/date you picked/i.test(page.text) : page.text.includes('Pinned date: 2027-01-03 (set 2026-12-25).'), page.text);
      assert.equal(page.asked, 1);
    }
  });

  test(`${look}: check-ins turned off in the profile`, async () => {
    const page = await open(look, { read: { ok: true, data: { followupsEnabled: false, entries: [] } }, followUps: '- next #1 2027-01-03 (set 2026-12-25)\n' });
    assert.ok(page.text.includes(route ? 'Check-ins are turned off in your profile.' : 'Follow-ups are turned off in your profile.'), page.text);
    assert.ok(page.text.includes(route ? 'is not used: check-ins are turned off.' : '(not used: follow-ups are turned off).'), page.text);
    noDate(look, page);
    assert.doesNotMatch(page.body, SEED);
  });

  test(`${look}: a number used twice takes only the entry of this company and role`, async () => {
    const rows = [[1, '2026-12-21', 'Applied'], [1, '2026-12-21', 'Applied', 'Other Ltd']];
    const other = entry({ company: 'Other Ltd', nextFollowupDate: '2027-01-09' });
    const found = await open(look, { rows, read: answer([other, entry()]) });
    assert.ok(found.text.includes(route ? 'Next check-in: 3 January 2027.' : 'Next follow-up: 2027-01-03'), found.text);
    assert.doesNotMatch(found.body, /calendar\?what=checkin|January 2027[^<]*9|2027-01-09/);
    for (const entries of [[other], [entry(), entry()]]) {
      const page = await open(look, { rows, read: answer(entries) });
      assert.ok(page.text.includes(route ? 'Another job uses this number, so its check-in date cannot be shown.' : 'Another job uses this number, so its follow-up date cannot be shown.'), page.text);
      noDate(look, page);
      assert.doesNotMatch(page.body, SEED);
    }
  });

  test(`${look}: gone quiet says how many are logged, and offers a first date`, async () => {
    const page = await open(look, { read: answer([entry({ urgency: 'cold', nextFollowupDate: null, followupCount: 3 })]) });
    assert.ok(page.text.includes(route ? 'Gone quiet: 3 check-ins are logged, so none is planned.' : 'Gone quiet: 3 follow-ups are logged, so none is planned.'), page.text);
    noDate(look, page);
    if (route) assert.match(page.body, SEED);
  });

  test(`${look}: cleared and nothing logged since`, async () => {
    const page = await open(look, { read: answer([]), followUps: '- next #1 2027-01-03 (set 2026-12-20)\n- cleared #1 2026-12-22\n' });
    assert.ok(page.text.includes(route ? 'No check-in is due: it was cleared and nothing has been logged since.' : 'No follow-up is due: it was cleared and nothing has been logged since.'), page.text);
    assert.match(page.text, /not used: (it|the application) was cleared/);
    noDate(look, page);
    if (route) assert.match(page.body, SEED);
  });

  test(`${look}: an entry the app could not read is "not available", not "none"`, async () => {
    const page = await open(look, { read: answer([{ num: 1 }]) });
    assert.ok(page.text.includes(unavailable[look]), page.text);
    noDate(look, page);
    assert.doesNotMatch(page.body, SEED);
  });

  test(`${look}: a row with no valid date, and a status the script plans nothing for`, async () => {
    const undated = await open(look, { rows: [[1, '', 'Applied']], read: answer([]) });
    assert.ok(undated.text.includes(route ? 'No check-in date: the job has no valid date.' : 'No follow-up date: the tracker row has no valid date.'), undated.text);
    noDate(look, undated);
    if (route) assert.match(undated.body, SEED);
    const interview = await open(look, { rows: [[1, '2026-12-21', 'Interview']], read: answer([]) });
    assert.ok(interview.text.includes(planned[look]), interview.text);
    noDate(look, interview);
    assert.doesNotMatch(interview.body, SEED);
  });

  test(`${look}: without a follow-ups.md the script's date still shows`, async () => {
    const page = await open(look, { followUps: null });
    assert.ok(page.text.includes(route ? 'Next check-in: 3 January 2027.' : 'Next follow-up: 2027-01-03'), page.text);
    assert.doesNotMatch(page.text, /No check-ins yet|No follow-ups file/);
  });
}

// Statuses the app does not know by name: the script understands them (states.yml aliases, a trailing date).
const ALIASES = ['Sent', 'Screening', 'aplicado', 'Applied 2026-12-20'];

for (const look of LOOKS) {
  const route = look === 'route';
  const dated = route ? 'Next check-in: 3 January 2027' : 'Next follow-up: 2027-01-03';

  test(`${look}: a status written another way shows the script's date, with its calendar line and forms`, async () => {
    for (const status of ALIASES) {
      const page = await open(look, { rows: [[1, '2026-12-21', status]], followUps: '- next #1 2027-01-03 (set 2026-12-25)\n', read: answer([entry({ nextOverride: '2027-01-03' })]) });
      assert.ok(page.text.includes(dated), `${status}: ${page.text}`);
      assert.ok(page.header.includes(route ? 'Next: check-in, 3 January 2027' : '2027-01-03 follow-up'), `${status}: ${page.header}`);
      assert.match(page.section, /calendar\?what=checkin"/, status);
      assert.doesNotMatch(page.text, /not used/, status);
      if (route) assert.match(page.body, /action="\/career\/do\/followup-snooze"/, status);
      assert.equal(page.asked, 1, status);
    }
  });

  test(`${look}: an unknown status without an entry plans nothing; a failed script says not available`, async () => {
    const none = await open(look, { rows: [[1, '2026-12-21', 'Waiting for magic']], read: answer([]) });
    assert.ok(none.text.includes(planned[look]), none.text);
    noDate(look, none);
    assert.doesNotMatch(none.body, /action="\/career\/do\/followup-/);
    const failed = await open(look, { rows: [[1, '2026-12-21', 'Sent']], read: 'throws', followUps: '- next #1 2027-01-03 (set 2026-12-25)\n' });
    assert.ok(failed.text.includes(unavailable[look]), failed.text);
    assert.doesNotMatch(failed.text, /status is not active/);
    noDate(look, failed);
  });

  test(`${look}: known statuses without check-ins do not ask the script`, async () => {
    for (const status of ['Speculative', 'Hired', 'Discarded', 'SKIP']) {
      const page = await open(look, { rows: [[1, '2026-12-21', status]] });
      assert.ok(page.text.includes(planned[look]), `${status}: ${page.text}`);
      assert.equal(page.asked, 0, status);
    }
  });

  test(`${look}: interview check-ins switched off says a picked date is not used`, async () => {
    const page = await open(look, { rows: [[1, '2026-12-21', 'Interview']], read: answer([]), followUps: '- next #1 2027-01-03 (set 2026-12-25)\n' });
    const words = route ? 'The date you picked, 3 January 2027, is not used: no check-in is planned for this status.'
      : 'Pinned date: 2027-01-03 (not used: no check-in is planned for this status).';
    assert.ok(page.text.includes(words), page.text);
  });

  test(`${look}: last contact is the script's newest check-in, else the log, when its date is real`, async () => {
    const followUps = '# Follow-ups\n\n- 2026-12-24 · #1 Example Co — sent a note\n';
    const last = (d) => (route ? `Last contact: ${Number(d.slice(8))} December.` : `Last contact: ${d}.`);
    const page = await open(look, { followUps, read: answer([entry({ followups: [{ date: '2026-12-24' }] })]) });
    assert.ok(page.text.includes(last('2026-12-24')), page.text);
    for (const followups of [[{ date: '2026-02-31' }], [], 'nonsense', [null]]) {
      const bad = await open(look, { followUps, read: answer([entry({ followups })]) });
      assert.ok(bad.text.includes(last('2026-12-21')), bad.text);
    }
  });
}

// ---- with the real script: compare dates only, its late and due words use the real day ----
const friendly = (iso) => `${Number(iso.slice(8))} ${iso.startsWith('2026-12') ? 'December' : 'January 2027'}`;
const OWN = 'followup_cadence:\n  responded_initial_days: 2\n  responded_subsequent_days: 10\n';

for (const [label, profile, followUps, rows, expected] of [
  ['standard settings', null, '# Follow-ups\n',
    [['Applied', 'Applied 2026-12-22'], ['Responded'], ['Assessment'], ['Interview']],
    ['2026-12-29', '2026-12-21', '2026-12-21', '2026-12-21']],
  ['own settings, a logged check-in and a picked date', OWN, `| num | appNum | date | company | role | channel | contact | notes |\n|---|---|---|---|---|---|---|---|\n| 1 | 1 | 2026-12-24 | Company 1 | Baker | Email | | |\n\n- next #2 2027-01-08 (set 2026-12-25)\n`,
    [['Responded'], ['Applied']],
    ['2027-01-03', '2027-01-08']],
  ['statuses written another way', null, '# Follow-ups\n\n- 2026-12-24 · #2 Company 2 — sent a note\n',
    [['Sent'], ['Screening'], ['aplicado'], ['Applied 2026-12-20']],
    ['2026-12-27', '2026-12-27', '2026-12-27', '2026-12-27']],
]) {
  test(`real script, ${label}: the job page and the Check-ins page show the same date`, async (t) => {
    const temp = makeTemp();
    copyJobSearch(temp.rootDir);
    writeFiles(temp.dataDir, {
      'career/data/applications.md': tracker(rows.map(([status, notes], i) => [i + 1, '2026-12-20', status, `Company ${i + 1}`, notes ?? 'hello'])),
      'career/data/follow-ups.md': followUps,
      ...(profile ? { 'career/config/profile.yml': profile } : {}),
    });
    const apps = {};
    for (const look of LOOKS) apps[look] = await startApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, today: TODAY, look });
    t.after(async () => { for (const look of LOOKS) await apps[look].close(); temp.cleanup(); });
    const list = (await get(apps.classic.port, '/career/follow-ups')).body.replace(/[\uFDD0\uFDD1]/g, '');
    for (const [i, date] of expected.entries()) {
      const num = i + 1;
      const rowText = textOf(new RegExp(`<tr id="checkin-${num}">[\\s\\S]*?</tr>`).exec(list)?.[0] ?? '');
      assert.ok(rowText.includes(date), `Check-ins page, job ${num}: ${rowText}`);
      for (const look of LOOKS) {
        const page = parts(look, (await get(apps[look].port, `/career/applications/${num}`)).body);
        const words = look === 'route' ? `Next check-in: ${friendly(date)}` : `Next follow-up: ${date}`;
        assert.ok(page.text.includes(words), `${look} job ${num}: ${page.text}`);
        if (label !== 'statuses written another way') continue;
        if (date > TODAY) assert.match(page.section, /calendar\?what=checkin"/, `${look} job ${num}`);
        if (num === 2) assert.ok(page.text.includes(look === 'route' ? 'Last contact: 24 December.' : 'Last contact: 2026-12-24.'), `${look}: ${page.text}`);
      }
    }
  });
}
