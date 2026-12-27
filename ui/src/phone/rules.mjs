// What a paired phone may do. An allow list with its own patterns: it takes nothing from the wirings, so a new page, action,
// run kind or address is refused until it is written here (test/phone-rules.test.mjs holds the full inventory).
// The answer is 'phone' (allowed), 'mac' (do this on your Mac), 'gone' (the task or confirmation asked about is not there;
// refused too) or, for two actions, 'fields': read the form and ask ruleForFields. Only 'phone' may go on to the app.
const set = (s) => new Set(s.trim().split(/\s+/));

const PHONE_ACTIONS = set(`status status-undo pdf-ready delete inbox-skip inbox-restore interview-date interview-remove
  followup-log followup-snooze followup-clear followup-seed followup-remove run-start run-apply run-cancel
  ai-evaluate ai-pdf ai-cover ai-offer ai-research cv-save profile-set scan-inbox-add cv-studio-save cv-upload shortlist-score
  portals-filters portals-set-url portals-start portals-add portals-add-url cover-pdf cover-pdf-confirmed design-set
  skills-answer project-add one-click-stop one-click-skip paste-jobs paste-link paste-gaps paste-pause paste-stop`);
const BY_FIELDS = set('run-start run-cancel');
const PHONE_NOTES = set('note-add note-edit note-delete entry-delete topic-delete topic-moved topic-new recording-add');
const PHONE_DRAFTS = set('cv-studio shortlist assistant apply-helper');
const PHONE_KINDS = set(`evaluate pdf cover research cv-ingest scan-free scan-companies ai-search cv-rewrite portal-check portal-find
  assistant employer-check notes-transcribe notes-summary reminder-draft interview-draft morning-brief letter-read letter-ask notes-ask
  notes-sum interview-prep outreach-draft offer-help company-ideas search-advice training-check project-read pitch-research pitch-write
  profile-update speak-transcribe form-fill people-ask learn-ask expense-ask`);
// "Apply for me" is Mac only, but a phone may stop or skip it.
const STOP_ONLY_KINDS = set('apply-read apply-prefill apply-fill apply-drive');
// The app puts these on its own runs, to mark a step of "Apply for me" or of a pasted list. A phone may not send them.
const OWN_MARKS = ['oneClick', 'bulk', 'bulkItem', 'postingRun'];

const PHONE_FILES = new Set([
  '/favicon.ico', '/static/style.css', '/static/favicon.svg', '/static/mark.svg',
  ...[...set('theme copy form-keep tray keys mask notes-record tasks-live speak focus report ai-choice refresh restore-wait')].map((n) => `/static/${n}.js`),
  ...[...set('base components career runs scan studio analytics assistant pages design prep life paste route route-focus route-pages')].map((n) => `/static/${n}.css`),
]);
// '/settings' is answered on a phone by its own small page (light or dark, hide private details), never the Mac's.
const PHONE_PAGES = set(`/ /settings /report /reminders /notes /tasks /tasks/count
  /career /career/applications /career/applications.csv /career/inbox /career/compare /career/selection /career/actions
  /career/follow-ups /career/history /career/runs /career/settings /career/cv /career/scan /career/apply-helper /career/analytics
  /career/portals /career/one-click /career/documents /career/design /career/assistant /career/skills /career/pitch
  /letters /letters/new /people /people/new /people/birthdays /learn /learn/new /learn/new-topic /learn/review
  /expenses /expenses/owed /expenses/owed/new /expenses/owed/split /expenses/transactions /expenses/new /expenses/review
  /expenses/import /expenses/budgets /expenses/currency /expenses/bills`);

const N = '\\d{1,6}';
const RUN = '\\d{8}-\\d{6}-[0-9a-f]{8}';
const ID = '[a-z0-9][a-z0-9-]{0,80}';
const UUID = '[0-9a-f-]{1,64}';
const HELP = '(?:prep|message|offer)';
const any = (list) => new RegExp(`^(?:${list.join('|')})$`);

const PHONE_GET = any([
  `/career/applications/${N}(?:/(?:apply|cv-studio|cover-draft))?`,
  `/career/applications/${N}/pdf/(?:cv|cover|sent-cv|sent-cover)(?:/download)?`,
  `/career/applications/${N}/calendar(?:/(?:saved|file))?`,
  `/career/applications/${N}/${HELP}/${RUN}`,
  `/career/(?:runs|one-click|paste)/${RUN}`,
  '/career/documents/[\\w.-]{1,80}/pdf',
  '/career/assistant/[\\w-]{1,64}',
  '/career/actions/[A-Za-z0-9_-]{1,64}',
  `/career/design/${ID}(?:/(?:picture\\.png|example\\.pdf))?`,
  '/(?:notes|learn|expenses|people|letters|reminders|career)/earlier-questions',
  `/notes/${ID}(?:/(?:handover|done|\\d{4}-\\d{2}-\\d{2}-${ID}|(?:answer|summary)/${RUN}))?`,
  `/notes/confirm/${UUID}`,
  `/reminders/${ID}(?:/(?:delete|calendar(?:/(?:saved|file))?))?`,
  `/letters/${ID}(?:/(?:edit|delete))?`,
  `/letters/(?:review|answer)/${RUN}`,
  `/(?:expenses|people|learn)/ask/${RUN}`,
  `/expenses/(?:t|bills)/${ID}(?:/delete)?`,
  `/expenses/owed/${ID}`,
  '/expenses/import/import-\\d{8}-[0-9a-f]{8}\\.csv',
  `/people/${ID}(?:/(?:edit|delete|log|gifts))?`,
  `/learn/${ID}(?:/name|/${ID}(?:/(?:edit|delete))?)?`,
  `/speak/status/${RUN}`,
  `/tasks/confirm/${RUN}`,
]);
const PHONE_POST = any([
  '/report',
  '/speak/(?:record|fill)',
  '/tasks/(?:ask|today)',
  `/career/applications/${N}/calendar(?:/gone)?`,
  `/career/applications/${N}/(?:claude/${HELP}|${HELP}/${RUN}/(?:save|cancel|retry|stop))`,
  `/notes/confirm/${UUID}`,
  `/notes/${ID}/(?:ask|summarise|point/(?:done|undo)|(?:answer|summary)/${RUN}/(?:point|save|close|cancel|retry|stop))`,
  `/reminders/(?:new|(?:done|snooze|undo|edit|delete)/${ID}|${ID}/calendar)`,
  `/letters/(?:new|pick-again|upload|(?:save|discard)/${RUN}|(?:done|noaction|reopen|edit|delete|ask)/${ID})`,
  `/people/(?:new|ask|(?:edit|delete|log|gift|snooze)/${ID}|(?:save|skip|answer|ideas)/${RUN})`,
  `/learn/(?:new|new-topic|ask|(?:rate|edit|delete|fill)/${ID}/${ID}|name/${ID}|(?:save|skip|answer)/${RUN}|drop/${ID})`,
  '/expenses/(?:new|ask|pick-again|review|import|budgets|category|currency|rates)',
  `/expenses/(?:(?:edit|delete)/${ID}|(?:save|skip|answer|again)/${RUN})`,
  '/expenses/(?:import|import-drop)/import-\\d{8}-[0-9a-f]{8}\\.csv',
  `/expenses/bills/(?:new|(?:edit|delete|paid)/${ID})`,
  `/expenses/owed/(?:new|split|(?:pay|remind|message)/${ID})`,
]);

const DO = /^\/career\/do\/([a-z][a-z0-9-]{0,40})$/;
const DRAFT = /^\/career\/draft\/([a-z][a-z-]{0,30})$/;
const NOTE = /^\/notes\/do\/([a-z][a-z-]{0,30})$/;
const PLAN = new RegExp(`^/career/confirm/(${UUID})$`);
const TASK = new RegExp(`^/tasks/(cancel|skip|retry|claude|apply|answer)/(${RUN})$`);

// The path as the app reads it (no query, no "#part", one trailing slash off), or null for one written in an odd way:
// encoded letters, a backslash, a double slash or a "." or ".." part. No address of the app needs any of these.
function pathOf(url) {
  if (typeof url !== 'string' || url[0] !== '/') return null;
  let path = url.split('#')[0].split('?')[0];
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return /[%\\]|\/\/|\/\.\.?(?:\/|$)/.test(path) ? null : path;
}

const yes = (ok) => (ok ? 'phone' : 'mac');

// A stored plan: its action and every run it would start.
function planRule(plan) {
  if (!plan) return 'gone';
  if (plan.single) return 'mac'; // one pasted job link: confirming it starts "Apply for me" (actions/paste-jobs.mjs)
  const kinds = [plan.run, ...(plan.startRuns ?? []), ...(plan.asks ?? [])].filter(Boolean).map((r) => r.kind);
  if (plan.action === 'run-start') kinds.push(plan.args?.kind);
  return yes(PHONE_ACTIONS.has(plan.action) && kinds.every((k) => PHONE_KINDS.has(k)));
}

// stop: cancel or skip, which "Apply for me" allows too. Every other verb would start or change the task.
function runRule(kind, stop) {
  if (!kind) return 'gone';
  return yes(PHONE_KINDS.has(kind) || (stop && STOP_ONLY_KINDS.has(kind)));
}

// ruleFor({ method, url, runKind: (id) => kind | null, plan: (id) => the stored plan | null })
export function ruleFor({ method, url, runKind, plan } = {}) {
  const path = pathOf(url);
  if (path === null || !['GET', 'HEAD', 'POST'].includes(method)) return 'mac';
  const confirm = PLAN.exec(path);
  if (confirm) return planRule(plan?.(confirm[1]));
  if (method !== 'POST') return yes(PHONE_PAGES.has(path) || PHONE_FILES.has(path) || PHONE_GET.test(path));
  const action = DO.exec(path)?.[1];
  if (action) return BY_FIELDS.has(action) ? 'fields' : yes(PHONE_ACTIONS.has(action));
  const draft = DRAFT.exec(path)?.[1];
  if (draft) return yes(PHONE_DRAFTS.has(draft));
  const note = NOTE.exec(path)?.[1];
  if (note) return yes(PHONE_NOTES.has(note));
  const task = TASK.exec(path);
  if (task) return runRule(runKind?.(task[2]), task[1] === 'cancel' || task[1] === 'skip');
  return yes(PHONE_POST.test(path));
}

// The second look, for the addresses where ruleFor says 'fields'. fields: the form as URLSearchParams.
export function ruleForFields({ url, fields, runKind } = {}) {
  const path = pathOf(url);
  const only = (name) => { const all = fields?.getAll(name) ?? []; return all.length === 1 ? all[0] : ''; };
  if (path === '/career/do/run-start') return yes(PHONE_KINDS.has(only('kind')) && !OWN_MARKS.some((n) => fields.has(n)));
  if (path !== '/career/do/run-cancel') return 'mac';
  const id = only('runId');
  return id ? runRule(runKind?.(id), true) : 'mac';
}
