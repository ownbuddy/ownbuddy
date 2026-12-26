// The URL patterns of the app, in one place. Every pattern is anchored; names are limited to a small alphabet.
export const DETAIL = /^\/career\/applications\/(\d{1,6})$/;
export const APPLY = /^\/career\/applications\/(\d{1,6})\/apply$/;
export const PDF_ROUTE = /^\/career\/applications\/(\d{1,6})\/pdf\/(cv|cover|sent-cv|sent-cover)(\/download)?$/;
export const CV_STUDIO = /^\/career\/applications\/(\d{1,6})\/cv-studio$/;
export const COVER_DRAFT = /^\/career\/applications\/(\d{1,6})\/cover-draft$/;
export const RUN_ROUTE = /^\/career\/runs\/(\d{8}-\d{6}-[0-9a-f]{8})$/;
// A run id inside a larger pattern (the Tasks routes).
export const RUN_ID = '\\d{8}-\\d{6}-[0-9a-f]{8}';
export const DOC_PDF = /^\/career\/documents\/([\w.-]{1,80})\/pdf$/;
export const CHAT_ROUTE = /^\/career\/assistant\/([\w-]{1,64})$/;
export const DRAFT_ROUTE = /^\/career\/draft\/([a-z][a-z-]{0,30})$/;
export const CONFIRM = /^\/career\/confirm\/([0-9a-f-]{1,64})$/;
export const ACTION_LOG = /^\/career\/actions\/([A-Za-z0-9_-]{1,64})$/;
export const DO_ROUTE = /^\/career\/do\/([a-z][a-z0-9-]{0,40})$/;
// The Notes tab: one topic, one call or note of it, and its handover page.
export const NOTE_TOPIC = /^\/notes\/([a-z0-9][a-z0-9-]{0,60})$/;
export const NOTE_ENTRY = /^\/notes\/([a-z0-9][a-z0-9-]{0,60})\/(\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]{0,60})$/;
// The Notes tab's write routes: one action, and the confirm page of its plan.
export const NOTE_DO = /^\/notes\/do\/([a-z][a-z-]{0,30})$/;
export const NOTE_CONFIRM = /^\/notes\/confirm\/([0-9a-f-]{36})$/;
export const NOTE_HANDOVER = /^\/notes\/([a-z0-9][a-z0-9-]{0,60})\/handover$/;
// "Add to calendar": the check page, then /saved, /file and (jobs only) /gone. A reminder id is never one of the
// verbs: /reminders/done/calendar marks the reminder called "calendar" as done.
export const CAL_JOB = /^\/career\/applications\/(\d{1,6})\/calendar(?:\/(saved|file|gone))?$/;
export const CAL_REMINDER = /^\/reminders\/(?!(?:new|done|snooze|undo|edit|delete)\/)([a-z0-9][a-z0-9-]{0,70})\/calendar(?:\/(saved|file))?$/;
// The only address a page may load by itself: the file just made.
export const CAL_FILE_HREF = /^\/(?:career\/applications\/\d{1,6}|reminders\/[a-z0-9][a-z0-9-]{0,70})\/calendar\/file\?[a-z0-9=&-]{1,220}$/;
export const CSV_ROUTE = '/career/applications.csv';
export const PDF_CSP = "default-src 'none'; object-src 'self'; plugin-types application/pdf; frame-ancestors 'none'";
export const SAFE_PDF_NAME = /^[\w.-]+\.pdf$/;
export const SAFE_CSV_NAME = /^[\w.-]+\.csv$/;
// The Design pages (tasks 12 and 13 fill them): the gallery, one design, and its picture and example PDF.
export const DESIGN_ONE = /^\/career\/design\/([a-z0-9-]{1,60})$/;
export const DESIGN_FILE = /^\/career\/design\/([a-z0-9-]{1,60})\/(picture\.png|example\.pdf)$/;
// The headers of every answer. Microphone is allowed for this page only (Record now on a Notes topic). connect-src 'self':
// a page may fetch only from this same server (the live Tasks count, tasks-live.js).
export const HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
};
