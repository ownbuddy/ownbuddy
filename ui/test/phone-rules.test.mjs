// What a paired phone may do (specs/iphone.md, section 4), and the inventory: every page, action, run kind, file and address
// pattern of the app is named here as "phone" or "Mac only". Something new fails this file until it is put in one of the two.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ruleFor, ruleForFields } from '../src/phone/rules.mjs';
import { DEFINITIONS, DRAFT_NAMES } from '../src/actions/registry.mjs';
import { NOTE_ACTIONS } from '../src/actions/notes.mjs';
import { kindsFor } from '../src/run/run-kinds/index.mjs';
import { PAGES } from '../src/pages-map.mjs';
import { pagesFor } from '../src/look/pages.mjs';
import { loadStatics } from '../src/statics.mjs';
import { HELPER_PAGES } from '../src/data/asks.mjs';
import { ASK_ROUTES } from '../src/tasks/tasks.mjs';

const RUN_KINDS = kindsFor({ copilot: true }); // every kind there is
const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const words = (s) => s.trim().split(/\s+/);
const RUN = '20261228-101500-0a1b2c3d';
const PLAN = '0f8b9c1e-1111-4222-8333-444455556666';

// ---- the inventory of names ----
const ACTIONS = {
  phone: words(`status status-undo pdf-ready delete inbox-skip inbox-restore interview-date interview-remove followup-log followup-snooze
    followup-clear followup-seed followup-remove run-apply ai-evaluate ai-pdf ai-cover ai-offer ai-research cv-save profile-set scan-inbox-add
    cv-studio-save cv-upload shortlist-score portals-filters portals-set-url portals-start portals-add portals-add-url cover-pdf
    cover-pdf-confirmed design-set skills-answer project-add one-click-stop one-click-skip paste-jobs paste-link paste-gaps paste-pause paste-stop`),
  body: words('run-start run-cancel'), // the answer depends on what the request says
  mac: words(`claude-set personalization-set memory-add cadence-set rules-set rules-add scheduled-create scheduled-edit scheduled-pause
    scheduled-resume scheduled-delete one-click-start one-click-retry one-click-anyway one-click-same one-click-login one-click-approve
    one-click-refill paste-apply paste-move paste-resume backup-restore backup-delete backup-recheck kept-show kept-remove backup-now
    restore-stop backup-weekly backup-place backup-show update-connect update-check update-now update-undo update-later update-skip
    mac-app-make mac-app-open mac-app-remove mac-app-tools mac-app-hide signin-start signin-cancel codex-signin-start codex-signin-cancel
    signin-retry ai-set ai-reset codex-check ollama-look ollama-check copilot-check copilot-signin-start copilot-signin-cancel copilot-sign-out setup-start check-run modules-set morning-set alerts-set look-set look-notice-seen job-set
    claude-check getting-ready-show`),
};
const NOTES = { phone: words('note-add note-edit note-delete entry-delete topic-delete topic-moved topic-new recording-add'), mac: [] };
const DRAFTS = { phone: words('cv-studio shortlist assistant apply-helper'), mac: words('settings') };
const KINDS = {
  phone: words(`evaluate pdf cover research cv-ingest scan-free scan-companies ai-search cv-rewrite portal-check portal-find assistant
    employer-check notes-transcribe notes-summary reminder-draft interview-draft morning-brief letter-read letter-ask notes-ask notes-sum
    interview-prep outreach-draft offer-help company-ideas search-advice training-check project-read pitch-research pitch-write profile-update
    speak-transcribe form-fill people-ask learn-ask expense-ask`),
  stop: words('apply-read apply-prefill apply-fill apply-drive'), // "Apply for me": a phone may stop or skip, nothing else
  mac: words('setup-claude setup-browser setup-schedule setup-schedule-remove claude-check codex-check ollama-look ollama-check copilot-check scheduled-run scheduled-due backup restore'),
};
const PAGE_NAMES = {
  phone: words(`/ /career /career/applications /career/inbox /career/compare /notes /career/selection /career/actions /career/follow-ups
    /career/history /career/runs /career/settings /career/cv /career/scan /career/apply-helper /career/analytics /career/portals
    /career/one-click /career/documents /career/design /career/assistant /career/skills /career/pitch /settings /reminders`),
  mac: words('/getting-ready /sign-in /sign-in/codex /sign-in/codex/set-up /sign-in/copilot /sign-in/copilot/set-up /settings/jobs /settings/backups /settings/check /settings/ollama /project'),
};
const STATICS = [
  '/static/style.css', '/static/favicon.svg', '/static/mark.svg',
  ...words('theme copy form-keep tray keys mask notes-record tasks-live speak focus report ai-choice refresh restore-wait').map((n) => `/static/${n}.js`),
  ...words('base components career runs scan studio analytics assistant pages design prep life paste route route-focus route-pages').map((n) => `/static/${n}.css`),
];

// ---- the inventory of address patterns found in ui/src ----
// [pattern as written, what a phone gets, "METHOD /example" ...]. 'mixed': the examples carry their own answer.
const g = (...p) => p.map((x) => `GET ${x}`);
const po = (...p) => p.map((x) => `POST ${x}`);
const ADDRESSES = [
  ['/^\\/career\\/applications\\/(\\d{1,6})$/', 'phone', g('/career/applications/12')],
  ['/^\\/career\\/applications\\/(\\d{1,6})\\/apply$/', 'phone', g('/career/applications/12/apply')],
  ['/^\\/career\\/applications\\/(\\d{1,6})\\/pdf\\/(cv|cover|sent-cv|sent-cover)(\\/download)?$/', 'phone', g('/career/applications/12/pdf/cv', '/career/applications/12/pdf/sent-cover/download')],
  ['/^\\/career\\/applications\\/(\\d{1,6})\\/cv-studio$/', 'phone', g('/career/applications/12/cv-studio')],
  ['/^\\/career\\/applications\\/(\\d{1,6})\\/cover-draft$/', 'phone', g('/career/applications/12/cover-draft')],
  ['/^\\/career\\/applications\\/(\\d{1,6})\\/calendar(?:\\/(saved|file|gone))?$/', 'phone', [...g('/career/applications/12/calendar', '/career/applications/12/calendar/saved', '/career/applications/12/calendar/file'), ...po('/career/applications/12/calendar', '/career/applications/12/calendar/gone')]],
  ['/^\\/reminders\\/(?!(?:new|done|snooze|undo|edit|delete)\\/)([a-z0-9][a-z0-9-]{0,70})\\/calendar(?:\\/(saved|file))?$/', 'phone', [...g('/reminders/pay-rent/calendar', '/reminders/pay-rent/calendar/file'), ...po('/reminders/pay-rent/calendar')]],
  ['/^\\/career\\/runs\\/(\\d{8}-\\d{6}-[0-9a-f]{8})$/', 'phone', g(`/career/runs/${RUN}`)],
  ['/^\\/career\\/documents\\/([\\w.-]{1,80})\\/pdf$/', 'phone', g('/career/documents/cv_1.2/pdf')],
  ['/^\\/career\\/assistant\\/([\\w-]{1,64})$/', 'phone', g('/career/assistant/chat_1')],
  ['/^\\/career\\/draft\\/([a-z][a-z-]{0,30})$/', 'phone', po('/career/draft/cv-studio')],
  ['/^\\/career\\/confirm\\/([0-9a-f-]{1,64})$/', 'phone', [...g(`/career/confirm/${PLAN}`), ...po(`/career/confirm/${PLAN}`)]],
  ['/^\\/career\\/actions\\/([A-Za-z0-9_-]{1,64})$/', 'phone', g('/career/actions/Ab_1')],
  ['/^\\/career\\/do\\/([a-z][a-z0-9-]{0,40})$/', 'mixed', ['phone POST /career/do/status', 'mac POST /career/do/update-now', 'fields POST /career/do/run-start']],
  ['/career/do/restore-stop', 'mac', po('/career/do/restore-stop')],
  ['/career/do/mac-app-', 'mac', po('/career/do/mac-app-make')],
  ['/career/applications.csv', 'phone', g('/career/applications.csv')],
  ['/favicon.ico', 'phone', g('/favicon.ico')],
  ['/^\\/career\\/design\\/([a-z0-9-]{1,60})$/', 'phone', g('/career/design/plain-one')],
  ['/^\\/career\\/design\\/([a-z0-9-]{1,60})\\/(picture\\.png|example\\.pdf)$/', 'phone', g('/career/design/plain-one/picture.png', '/career/design/plain-one/example.pdf')],
  ['/^\\/career\\/one-click\\/(\\d{8}-\\d{6}-[0-9a-f]{8})$/', 'phone', g(`/career/one-click/${RUN}`)],
  ['/^\\/career\\/paste\\/(\\d{8}-\\d{6}-[0-9a-f]{8})$/', 'phone', g(`/career/paste/${RUN}`)],
  ['/^\\/(notes|learn|expenses|people|letters|reminders|career)\\/earlier-questions$/', 'phone', g(...words('notes learn expenses people letters reminders career').map((m) => `/${m}/earlier-questions`))],
  ['`^/career/applications/(\\\\d{1,6})/(${PAGES})/(${RUN_ID})$`', 'phone', g(`/career/applications/12/prep/${RUN}`, `/career/applications/12/offer/${RUN}`)],
  ['`^/career/applications/(\\\\d{1,6})/(?:claude/(${PAGES})|(${PAGES})/(${RUN_ID})/(save|cancel|retry|stop))$`', 'phone', po('/career/applications/12/claude/message', `/career/applications/12/prep/${RUN}/retry`)],
  // Notes
  ['/^\\/notes\\/([a-z0-9][a-z0-9-]{0,60})$/', 'phone', g('/notes/garden')],
  ['/^\\/notes\\/([a-z0-9][a-z0-9-]{0,60})\\/(\\d{4}-\\d{2}-\\d{2}-[a-z0-9][a-z0-9-]{0,60})$/', 'phone', g(`/notes/garden/2026-12-28-${'a'.repeat(61)}`)],
  ['/^\\/notes\\/([a-z0-9][a-z0-9-]{0,60})\\/handover$/', 'phone', g('/notes/garden/handover')],
  ['/^\\/notes\\/do\\/([a-z][a-z-]{0,30})$/', 'phone', po('/notes/do/note-add')],
  ['/^\\/notes\\/confirm\\/([0-9a-f-]{36})$/', 'phone', [...g(`/notes/confirm/${PLAN}`), ...po(`/notes/confirm/${PLAN}`)]],
  ['/^\\/notes\\/(?:do\\/[a-z][a-z-]{0,30}|confirm\\/[0-9a-f-]{36})$/', 'phone', po('/notes/do/topic-new', `/notes/confirm/${PLAN}`)],
  ['`^/notes/(${T})/(?:(ask|summarise)|point/(done|undo)|(answer|summary)/(${RUN_ID})/(point|save|close|cancel|retry|stop))$`', 'phone', po('/notes/garden/ask', '/notes/garden/point/done', `/notes/garden/summary/${RUN}/stop`)],
  ['`^/notes/(${T})/(answer|summary)/(${RUN_ID})$`', 'phone', g(`/notes/garden/answer/${RUN}`)],
  ['`^/notes/(${T})/done$`', 'phone', g('/notes/garden/done')],
  // Reminders, letters, expenses, people, study, speak, tasks
  ['`^/reminders/(${ID})(/delete)?$`', 'phone', g('/reminders/pay-rent', '/reminders/pay-rent/delete')],
  ['`^/reminders/(?:new|(done|snooze|undo|edit|delete)/(${ID}))$`', 'phone', po('/reminders/new', '/reminders/done/calendar')],
  ['`^/letters/(${ID})(?:/(edit|delete))?$`', 'phone', g('/letters/tax-office', '/letters/tax-office/edit')],
  ['`^/letters/(review|answer)/(${RUN_ID})$`', 'phone', g(`/letters/review/${RUN}`)],
  ['`^/letters/(?:new|pick-again|upload|(save|discard)/(${RUN_ID})|(done|noaction|reopen|edit|delete|ask)/(${ID}))$`', 'phone', po('/letters/new', '/letters/upload', '/letters/pick-again', `/letters/save/${RUN}`, '/letters/ask/tax-office')],
  ['/letters', 'phone', g('/letters')],
  ['/letters/new', 'phone', [...g('/letters/new'), ...po('/letters/new')]],
  ['/letters/upload', 'phone', po('/letters/upload')],
  ['/letters/pick-again', 'phone', po('/letters/pick-again')],
  ['`^/expenses/ask/(${RUN_ID})$`', 'phone', g(`/expenses/ask/${RUN}`)],
  ['`^/expenses/t/(${ROW_ID})(/delete)?$`', 'phone', g('/expenses/t/0a1b2c3d4e', '/expenses/t/0a1b2c3d4e/delete')],
  ['`^/expenses/bills/(${BILL_ID})(/delete)?$`', 'phone', g('/expenses/bills/power', '/expenses/bills/power/delete')],
  ['`^/expenses/owed/(${PERSON_ID})$`', 'phone', g('/expenses/owed/sam')],
  ['/^\\/expenses\\/import\\/(import-\\d{8}-[0-9a-f]{8}\\.csv)$/', 'phone', g('/expenses/import/import-20261228-0a1b2c3d.csv')],
  ['`^/expenses/(?:new|ask|pick-again|review|import|budgets|category|currency|rates|(edit|delete)/(${ROW_ID})|(save|skip|answer|again)/(${RUN_ID})|(import|import-drop)/(import-\\\\d{8}-[0-9a-f]{8}\\\\.csv)|bills/(?:new|(edit|delete|paid)/(${BILL_ID}))|owed/(?:new|split|(pay|remind|message)/(${PERSON_ID})))$`', 'phone',
    po(...words('new ask pick-again review import budgets category currency rates edit/0a1b2c3d4e import-drop/import-20261228-0a1b2c3d.csv bills/new bills/paid/power owed/new owed/split owed/remind/sam').map((x) => `/expenses/${x}`), `/expenses/again/${RUN}`)],
  ...words('/expenses /expenses/owed /expenses/transactions /expenses/bills').map((p) => [p, 'phone', g(p)]),
  ...words('/expenses/new /expenses/review /expenses/import /expenses/budgets /expenses/currency /expenses/owed/new /expenses/owed/split /expenses/bills/new').map((p) => [p, 'phone', po(p)]),
  ...words('/expenses/ask /expenses/category /expenses/rates /expenses/pick-again').map((p) => [p, 'phone', po(p)]),
  ['/expenses/owed/', 'phone', po('/expenses/owed/pay/sam')],
  ['`^/people/(${PERSON_ID})(?:/(edit|delete|log|gifts))?$`', 'phone', g('/people/sam', '/people/sam/gifts')],
  ['`^/people/ask/(${RUN_ID})$`', 'phone', g(`/people/ask/${RUN}`)],
  ['`^/people/(?:new|ask|(edit|delete|log|gift|snooze)/(${PERSON_ID})|(save|skip|answer|ideas)/(${RUN_ID}))$`', 'phone', po('/people/new', '/people/ask', '/people/gift/sam', `/people/ideas/${RUN}`)],
  ['/people', 'phone', g('/people')],
  ['/people/new', 'phone', g('/people/new')],
  ['/people/birthdays', 'phone', g('/people/birthdays')],
  ['/people/ask', 'phone', po('/people/ask')],
  ['`^/learn/(${TOPIC_ID})(?:/(name)|/(${Q_ID})(?:/(edit|delete))?)?$`', 'phone', g('/learn/sql', '/learn/sql/name', '/learn/sql/what-is-a-join/edit')],
  ['`^/learn/ask/(${RUN_ID})$`', 'phone', g(`/learn/ask/${RUN}`)],
  ['`^/learn/(?:new|new-topic|ask|(rate|edit|delete|fill)/(${TOPIC_ID})/(${Q_ID})|name/(${TOPIC_ID})|(save|skip|answer)/(${RUN_ID})|drop/(${TOPIC_ID}))$`', 'phone', po('/learn/new', '/learn/rate/sql/what-is-a-join', '/learn/name/sql', '/learn/drop/sql', `/learn/save/${RUN}`)],
  ...words('/learn /learn/review').map((p) => [p, 'phone', g(p)]),
  ...words('/learn/new /learn/new-topic').map((p) => [p, 'phone', [...g(p), ...po(p)]]),
  ['/learn/ask', 'phone', po('/learn/ask')],
  ['/^\\/speak\\/(?:record|fill)$/', 'phone', po('/speak/record', '/speak/fill')],
  ['/speak/record', 'phone', po('/speak/record')],
  ['`^/speak/status/(${RUN_ID})$`', 'phone', g(`/speak/status/${RUN}`)],
  ['`^/tasks/(?:ask|today|(cancel|retry|skip|apply|answer|claude)/(${RUN_ID}))$`', 'phone', po('/tasks/ask', '/tasks/today', `/tasks/retry/${RUN}`, `/tasks/cancel/${RUN}`)],
  ['`^/tasks/confirm/(${RUN_ID})$`', 'phone', g(`/tasks/confirm/${RUN}`)],
  ['/tasks', 'phone', g('/tasks')],
  ['/tasks/count', 'phone', g('/tasks/count')],
  ['/tasks/today', 'phone', po('/tasks/today')],
  ['/report', 'phone', [...g('/report'), ...po('/report')]],
  // Mac only
  ['/restore', 'mac', g('/restore')],
  ['/restore/state', 'mac', g('/restore/state')],
  ['/mac-app/state', 'mac', g('/mac-app/state')],
  ['/settings/iphone/off', 'mac', po('/settings/iphone/off')],
  ['/settings/iphone/seen', 'mac', po('/settings/iphone/seen')],
  ['/settings/iphone/remove', 'mac', po('/settings/iphone/remove')],
  ['/settings/iphone', 'mac', g('/settings/iphone')],
  ['/settings/iphone/on', 'mac', po('/settings/iphone/on')],
  ['/settings/iphone/check', 'mac', po('/settings/iphone/check')],
  ['/settings/iphone/code', 'mac', po('/settings/iphone/code')],
  ['/settings/iphone/cancel', 'mac', po('/settings/iphone/cancel')],
  ['/settings/iphone/answer', 'mac', po('/settings/iphone/answer')],
  // The door's own pairing pages: gate.mjs answers them before the list is asked, and the list refuses them.
  ['/pair', 'mac', [...g('/pair'), ...po('/pair')]],
  ['/pair/wait', 'mac', g('/pair/wait')],
  ['/pair/cancel', 'mac', po('/pair/cancel')],
];
// Patterns that only look at an address somewhere else (a link, a back button, the menu): nothing is served by them.
const NOT_SERVED = [
  // Phone files the gate serves before the rules are asked (statics.mjs, loadPhoneStatics).
  '/phone-sw.js', '/static/icon-180.png', '/static/manifest.webmanifest', '/static/phone.css', '/static/phone.js', '/static/phone-app.css',
  '/', '/career/', '/career/actions/', '/career/analytics?view=advice', '/tasks/', '/owed',
  '/^\\/$/', '/^\\/[a-z]\\//', '/^\\/\\//', '/^\\/?([\\w:]*)/', '/^\\/(?![/\\\\])/', '/^\\/(?![\\/\\\\])[^\\r\\n\\\\]*$/',
  '/^\\/(?:$|(?:career|people|reminders|notes|letters|expenses|learn|tasks|project|problem)(?:\\/|$))/',
  '/^\\/(?:career\\/applications\\/\\d{1,6}|reminders\\/[a-z0-9][a-z0-9-]{0,70})\\/calendar\\/file\\?[a-z0-9=&-]{1,220}$/',
  '/^\\/(?:reminders(?:\\/[^/]+\\/calendar\\/saved)?|career\\/applications\\/\\d+(?:\\/calendar\\/saved)?)$/',
  '/^\\/career$/', '/^\\/career(?:\\/[\\w./-]{1,100})?$/', '/^\\/career\\/(cv|skills|documents)/', '/^\\/career\\/(scan|pitch)/',
  '/^\\/career\\/actions\\/([^/?#]+)/', '/^\\/career\\/confirm\\/([^/?#]+)$/', '/^\\/career\\/analytics(\\?|$)/', '/^\\/career\\/analytics/',
  '/^\\/career\\/applications$/', '/^\\/career\\/applications\\/\\d+$/', '/^\\/career\\/applications\\/\\d+\\//', '/^\\/career\\/applications\\/\\d+\\/cover-draft$/',
  '/^\\/career\\/applications\\/\\d{1,6}$/', '/^\\/career\\/applications\\/\\d{1,6}\\/cover-draft$/',
  '/^\\/career\\/applications\\/\\d+$|^\\/(?:people|reminders|notes|letters|learn|expenses\\/t)\\/(?!new$|do\\/|earlier-questions$)./',
  '`^/career/applications/${Number(item)}(?:/|$)`', '/^\\/career\\/apply-helper/', '/^\\/career\\/assistant/', '/^\\/career\\/cv$/',
  '/^\\/career\\/design(\\/|$)/', '/^\\/career\\/design/', '/^\\/career\\/do\\/([\\w-]+)/', '/^\\/career\\/documents/', '/^\\/career\\/follow-ups/',
  '/^\\/career\\/history/', '/^\\/career\\/inbox/', '/^\\/career\\/one-click/', '/^\\/career\\/paste/', '/^\\/career\\/portals/', '/^\\/career\\/runs/',
  '/^\\/career\\/scan(\\?|$)/', '/^\\/career\\/scan/', '/^\\/career\\/settings/', '/^\\/career\\/settings|^\\/settings/', '/^\\/settings\\b/',
  '/^\\/getting-ready$/', '/^\\/(?:getting-ready|sign-in)(?:\\/|$)/', '/^\\/letters\\/[a-z0-9][a-z0-9-]{0,70}$/', '/^\\/reminders(?:\\/[a-z0-9][a-z0-9-]{0,70})?(?:\\?[\\w=&%.+-]*)?$/',
  // Addresses of the old Job hunt screens, turned into today's by data/assistant-actions.mjs
  '/^\\/analytics$/', '/^\\/apply$/', '/^\\/config$/', '/^\\/cv$/', '/^\\/inbox$/', '/^\\/pipeline$/', '/^\\/pipeline\\/(\\d{1,6})$/', '/^\\/portals$/', '/^\\/runs$/', '/^\\/scan$/',
];

// Every way ui/src writes an address it compares with: a ^/ pattern, path === '/x', startsWith, a constant, a '/x': key.
const WHOLE = [/\/\^\\\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])*\/[a-z]*/g, /`\^\/[^`]*`/g, /'\^\/[^']*'/g];
const PART = [/\bpath(?:name)?\s*[!=]==\s*'(\/[^']*)'/g, /'(\/[^']*)'\s*[!=]==\s*path\b/g, /\bpath\.startsWith\('(\/[^']*)'/g,
  /\b[A-Z_]*(?:ROUTE|POST|PATH)\s*=\s*'(\/[^']*)'/g, /'(\/[\w./-]*)'\s*:/g, /\bcase\s+'(\/[^']*)'/g];
export function patternsIn(text) {
  return [...WHOLE.flatMap((re) => [...text.matchAll(re)].map((m) => m[0])), ...PART.flatMap((re) => [...text.matchAll(re)].map((m) => m[1]))];
}
function addressesInSource() {
  const files = readdirSync(SRC, { recursive: true }).filter((f) => f.endsWith('.mjs') && f !== join('phone', 'rules.mjs'));
  return [...new Set(files.flatMap((f) => patternsIn(readFileSync(join(SRC, f), 'utf8'))))];
}

// What the code has and the inventory does not (new), and the other way round (gone).
const compare = (found, listed) => ({ new: found.filter((x) => !listed.includes(x)).sort(), gone: listed.filter((x) => !found.includes(x)).sort() });
const NONE = { new: [], gone: [] };
const all = (groups) => Object.values(groups).flat();
const listedAddresses = () => [...ADDRESSES.map((a) => a[0]), ...NOT_SERVED, ...PAGE_NAMES.phone, ...PAGE_NAMES.mac, ...STATICS];

const ask = (line, look) => { const [method, url] = line.split(' '); return ruleFor({ method, url, ...look }); };
const KNOWN = { runKind: () => 'evaluate', plan: () => ({ action: 'run-start', args: { kind: 'evaluate' } }) };

test('every action, draft, run kind, page and static file is named phone or Mac only', () => {
  assert.deepEqual(compare(Object.keys(DEFINITIONS), all(ACTIONS)), NONE, 'actions');
  assert.deepEqual(compare(Object.keys(NOTE_ACTIONS), all(NOTES)), NONE, 'note actions');
  assert.deepEqual(compare([...DRAFT_NAMES], all(DRAFTS)), NONE, 'drafts');
  assert.deepEqual(compare(Object.keys(RUN_KINDS), all(KINDS)), NONE, 'run kinds');
  const pages = [...new Set([...Object.keys(PAGES), ...Object.keys(pagesFor('route', PAGES))])];
  assert.deepEqual(compare(pages, all(PAGE_NAMES)), NONE, 'pages');
  assert.deepEqual(compare(Object.keys(loadStatics(join(SRC, '..', 'static'))), STATICS), NONE, 'static files');
  // A note action that is Mac only would also need a check on /notes/confirm/<id>.
  assert.deepEqual(NOTES.mac, []);
});

test('every address pattern in ui/src is in the inventory', () => {
  const found = addressesInSource();
  const listed = listedAddresses();
  assert.deepEqual(found.filter((x) => !listed.includes(x)).sort(), [], 'new or changed: put it in ADDRESSES as phone or Mac only');
  assert.deepEqual([...ADDRESSES.map((a) => a[0]), ...NOT_SERVED].filter((x) => !found.includes(x)).sort(), [], 'gone from the code: take it out here');
});

test('a made up action, run kind or address is caught', () => {
  assert.deepEqual(compare([...Object.keys(DEFINITIONS), 'made-up-action'], all(ACTIONS)).new, ['made-up-action']);
  assert.deepEqual(compare([...Object.keys(RUN_KINDS), 'made-up-kind'], all(KINDS)).new, ['made-up-kind']);
  const fixture = "export const MADE_POST = /^\\/made\\/up$/;\nif (path === '/made-up') go();\nconst P = new RegExp(`^/made/(${ID})$`);";
  assert.deepEqual(compare(patternsIn(fixture), listedAddresses()).new, ['/^\\/made\\/up$/', '/made-up', '`^/made/(${ID})$`']);
});

test('the rules answer each named action, draft, page and static file as the inventory says', () => {
  for (const [kind, names] of Object.entries(ACTIONS)) for (const n of names) assert.equal(ask(`POST /career/do/${n}`), kind === 'body' ? 'fields' : kind, n);
  for (const n of NOTES.phone) assert.equal(ask(`POST /notes/do/${n}`), 'phone', n);
  for (const [to, names] of Object.entries(DRAFTS)) for (const n of names) assert.equal(ask(`POST /career/draft/${n}`), to, n);
  for (const [to, names] of Object.entries(PAGE_NAMES)) for (const n of names) assert.equal(ask(`GET ${n}`), to, n);
  for (const s of STATICS) assert.equal(ask(`GET ${s}`), 'phone', s);
});

test('the rules answer each address pattern as the inventory says', () => {
  for (const [pattern, to, examples] of ADDRESSES) {
    for (const e of examples) {
      const [want, line] = to === 'mixed' ? [e.split(' ')[0], e.slice(e.indexOf(' ') + 1)] : [to, e];
      assert.equal(ask(line, KNOWN), want, `${line} (${pattern})`);
    }
  }
});

test('anything unknown is refused', () => {
  for (const line of ['GET /nothing', 'POST /nothing', 'POST /career/do/made-up', 'POST /career/draft/made-up', 'POST /notes/do/made-up',
    'GET /settings/made-up', 'GET /static/made-up.js', 'POST /settings', 'POST /', 'PUT /reminders/new', 'DELETE /reminders/pay-rent',
    'OPTIONS /', 'GET /career/applications/12/made-up', `POST /career/runs/${RUN}`, 'POST /tasks/count']) assert.equal(ask(line, KNOWN), 'mac', line);
  assert.equal(ruleFor({ method: 'GET', url: undefined }), 'mac');
});

test('odd addresses do not get around a rule', () => {
  for (const url of ['/settings/backups/', '/settings//backups', '//settings/backups', '/settings/backups//', '/Settings/Backups', '/SETTINGS',
    '/settings%2Fbackups', '/settings/%62ackups', '/%73ettings/backups', '/reminders/..%2Fsettings', '/reminders/../settings/backups',
    '/career/documents/../pdf', '/notes/./../settings', '/settings\\backups', '/settings/backups;x', '/settings/backups?as=/reminders',
    '/settings/backups#/reminders', '/restore?x=1', 'http://localhost/reminders', 'reminders', '', '*', '/reminders\n', '/reminders ']) {
    assert.equal(ruleFor({ method: 'GET', url }), 'mac', JSON.stringify(url));
  }
  // As the app reads it: one trailing slash and the query do not change which page it is.
  for (const url of ['/reminders/', '/reminders?x=/settings/backups', '/reminders#/settings/backups']) assert.equal(ruleFor({ method: 'GET', url }), 'phone', url);
  assert.equal(ask('POST /career/do/update-now/'), 'mac');
  assert.equal(ask('POST /career/do/status?do=update-now'), 'phone');
  assert.equal(ask('HEAD /settings/backups'), 'mac');
  assert.equal(ask('HEAD /reminders'), 'phone');
  assert.equal(ask('post /reminders/new'), 'mac');
});

const start = (fields, look) => ruleForFields({ url: '/career/do/run-start', fields: new URLSearchParams(fields), ...look });

test('run-start: only a phone kind, and exactly one', () => {
  for (const [to, kinds] of Object.entries(KINDS)) for (const k of kinds) assert.equal(start({ kind: k }), to === 'phone' ? 'phone' : 'mac', k);
  assert.equal(start({ kind: 'backup' }), 'mac');
  assert.equal(start({ kind: 'restore' }), 'mac');
  assert.equal(start({ kind: 'made-up' }), 'mac');
  assert.equal(start({}), 'mac');
  assert.equal(start('kind=evaluate&kind=backup'), 'mac');
  assert.equal(start('kind=backup&kind=evaluate'), 'mac');
  assert.equal(start('Kind=evaluate'), 'mac');
  assert.equal(ruleForFields({ url: '/career/do/run-start' }), 'mac');
  assert.equal(ruleForFields({ url: '/career/do/update-now', fields: new URLSearchParams({ kind: 'evaluate' }) }), 'mac');
  // The kinds the app starts from a helper page or the ask box are all phone kinds.
  for (const k of [...Object.values(HELPER_PAGES), ...Object.values(ASK_ROUTES).map((r) => r.kind)]) assert.ok(KINDS.phone.includes(k), k);
});

test('stop, skip, retry and "use Claude" look at the kind of the run', () => {
  const by = (kind) => ({ runKind: (id) => (id === RUN ? kind : null) });
  const cancel = (kind) => ruleForFields({ url: '/career/do/run-cancel', fields: new URLSearchParams({ runId: RUN }), ...by(kind) });
  for (const [to, kinds] of Object.entries(KINDS)) {
    for (const k of kinds) {
      for (const verb of ['cancel', 'skip']) assert.equal(ask(`POST /tasks/${verb}/${RUN}`, by(k)), to === 'mac' ? 'mac' : 'phone', `${verb} ${k}`);
      assert.equal(cancel(k), to === 'mac' ? 'mac' : 'phone', k);
      for (const verb of ['retry', 'claude', 'apply', 'answer']) assert.equal(ask(`POST /tasks/${verb}/${RUN}`, by(k)), to === 'phone' ? 'phone' : 'mac', `${verb} ${k}`);
    }
  }
  assert.equal(cancel('made-up'), 'mac');
  assert.equal(cancel(null), 'gone');
  assert.equal(ask(`POST /tasks/retry/${RUN}`), 'gone'); // no way to look the run up
  assert.equal(ruleForFields({ url: '/career/do/run-cancel', fields: new URLSearchParams(`runId=${RUN}&runId=x`), ...by('evaluate') }), 'mac');
});

test('a stored plan is checked again when it is looked at or confirmed from a phone', () => {
  const with_ = (plan) => ({ plan: (id) => (id === PLAN ? plan : null) });
  const both = (plan) => {
    const a = ask(`GET /career/confirm/${PLAN}`, with_(plan));
    assert.equal(ask(`POST /career/confirm/${PLAN}`, with_(plan)), a);
    return a;
  };
  assert.equal(both({ action: 'status' }), 'phone');
  assert.equal(both({ action: 'run-start', args: { kind: 'evaluate' } }), 'phone');
  assert.equal(both({ action: 'ai-evaluate', run: { kind: 'evaluate' } }), 'phone');
  assert.equal(both({ action: 'shortlist-score', startRuns: [{ kind: 'evaluate' }] }), 'phone');
  for (const plan of [{ action: 'update-now' }, { action: 'backup-delete' }, { action: 'one-click-start', asks: [{ kind: 'evaluate' }] }, { action: 'made-up' }, {},
    { action: 'run-start', args: { kind: 'backup' } }, { action: 'run-start', args: {} }, { action: 'run-start' }, { action: 'run-start', args: { kind: 'evaluate' }, run: { kind: 'restore' } },
    { action: 'shortlist-score', startRuns: [{ kind: 'evaluate' }, { kind: 'backup' }] }, { action: 'ai-offer', asks: [{ kind: 'apply-fill' }] }]) {
    assert.equal(both(plan), 'mac', JSON.stringify(plan));
  }
  assert.equal(both(null), 'gone'); // expired or unknown: not "Do this on your Mac"
  assert.equal(ask(`POST /career/confirm/${PLAN}`), 'gone');
});

test('one pasted job link starts "Apply for me", so its confirm page is Mac only', () => {
  const plan = () => ({ action: 'paste-jobs', single: true, args: { url: 'https://jobs.example.test/1' }, asks: [{ kind: 'evaluate', params: {} }] });
  for (const method of ['GET', 'POST']) assert.equal(ask(`${method} /career/confirm/${PLAN}`, { plan }), 'mac', method);
});

test('run-start from a phone may not carry the marks the app puts on its own runs', () => {
  for (const mark of ['oneClick', 'bulk', 'bulkItem', 'postingRun']) assert.equal(start({ kind: 'evaluate', [mark]: RUN }), 'mac', mark);
});

// ---- the indirect ways: an action that calls another action, and every place that starts a run ----
// A phone-allowed action must not reach a refused one by calling it. A new call or start fails here until someone has
// looked at it: rules.mjs refuses the way in (as for one pasted job link), or what is reached is a phone thing too.
const HANDS_ON = {
  'actions/paste-jobs.mjs': ['statusActions.status.plan', // phone
    "oneClick['one-click-start'].validate", "oneClick['one-click-start'].plan", "oneClick['one-click-start'].confirmed"], // refused: plan.single
  'actions/cv-upload.mjs': ["runActions['run-start'].plan"], // kind cv-ingest: phone
  'actions/setup.mjs': ["actions['rules-set'].plan"], // from rules-add: both Mac
  'tasks/say-save.mjs': ["stack.actions['interview-date']"], // phone
};
// Every "runs.start(" by file. A kind written out must be a phone kind, unless the whole way there is Mac only.
const STARTS = {
  'actions/ai-app.mjs': ['offer-help'], 'actions/ai-choice.mjs': ['kind', 'codex-check', 'copilot-check'], 'actions/assistant.mjs': ['r.kind', 'kind'], 'actions/cv-upload.mjs': ['cv-ingest'],
  'actions/getting-ready.mjs': ['claude-check'], 'actions/notes.mjs': ['notes-transcribe'], 'actions/registry.mjs': ['plan.run.kind'], 'actions/runs.mjs': ['plan.args.kind'],
  'actions/signin.mjs': ['old.kind'], 'career-claude-wiring.mjs': ['kind'], 'care-wiring.mjs': ['restore'], 'expenses-wiring.mjs': ['expense-ask'],
  'letters-wiring.mjs': ['letter-read', 'letter-ask'], 'notes-claude-wiring.mjs': ['kind'], 'people-wiring.mjs': ['people-ask'], 'run/one-click-run.mjs': ['next.kind', 'kind'],
  'run/paste-run.mjs': ['kind'], 'run/signin.mjs': ['claude-check', 'codex-check', 'copilot-check'], 'speak-wiring.mjs': ['speak-transcribe', 'form-fill'], 'study-wiring.mjs': ['learn-ask'],
  'tasks/wiring.mjs': ['run.kind', 'MORNING', 'r.kind', 'run.kind', 'run.kind'], 'today/schedule.mjs': ['KIND'],
};
const MAC_STARTS = ['codex-check', 'copilot-check', 'claude-check', 'restore'];
const handsOn = (text) => [...text.matchAll(/\b(?:stack\.actions|\w*[aA]ctions|oneClick)(?:\['[\w-]+'\]|\.[\w-]+(?=\.(?:validate|plan|confirmed|runDirect)\b))(?:\.(?:validate|plan|confirmed|runDirect)\b)?/g)]
  .filter((m) => !/^\s*=[^=]/.test(text.slice(m.index + m[0].length))).map((m) => m[0]); // not where one is defined
const starts = (text) => [...text.matchAll(/(?:\bruns|getRuns\(\))\??\.start\(\s*([^,)]+)/g)].map((m) => m[1].replaceAll("'", '').trim());

test('every call from one action to another, and every start of a run, has been looked at', () => {
  const found = { calls: {}, starts: {} };
  for (const f of readdirSync(SRC, { recursive: true }).filter((n) => n.endsWith('.mjs')).sort()) {
    const text = readFileSync(join(SRC, f), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    if (handsOn(text).length) found.calls[f] = handsOn(text);
    if (starts(text).length) found.starts[f] = starts(text);
  }
  assert.deepEqual(found.calls, HANDS_ON);
  assert.deepEqual(found.starts, STARTS);
  const literal = Object.values(STARTS).flat().filter((k) => Object.hasOwn(RUN_KINDS, k));
  for (const k of literal) assert.ok(KINDS.phone.includes(k) || MAC_STARTS.includes(k), k);
  // A run that goes on to a second one by itself stays with phone kinds.
  const chained = readdirSync(join(SRC, 'run', 'run-kinds')).flatMap((f) => [...readFileSync(join(SRC, 'run', 'run-kinds', f), 'utf8').matchAll(/next: \{ kind: '([a-z-]+)'/g)].map((m) => m[1]));
  assert.ok(chained.length >= 2);
  for (const k of chained) assert.ok(KINDS.phone.includes(k), k);
  assert.ok(handsOn("return oneClick['one-click-start'].plan(a)").length && handsOn('actions.made.runDirect(a)').length && starts("ctx.runs?.start('backup', {})")[0] === 'backup');
});
