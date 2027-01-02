// The kind of page a problem report is about, never its real address. The answer is always one of the fixed strings
// here, so no number, name or folder path from an address can reach a report.
const PAGES = [
  '/', '/settings', '/settings/jobs', '/settings/check', '/settings/ollama', '/tasks', '/getting-ready', '/sign-in', '/sign-in/codex', '/sign-in/copilot', '/project', '/report',
  '/career', '/career/applications', '/career/applications/<number>', '/career/applications/<number>/apply',
  '/career/applications/<number>/cv-studio', '/career/applications/<number>/cover-draft',
  '/career/inbox', '/career/compare', '/career/selection', '/career/actions', '/career/actions/<id>', '/career/follow-ups',
  '/career/history', '/career/runs', '/career/runs/<id>', '/career/settings', '/career/cv', '/career/scan', '/career/apply-helper',
  '/career/analytics', '/career/portals', '/career/one-click', '/career/one-click/<id>', '/career/documents', '/career/design',
  '/career/design/<name>', '/career/assistant', '/career/assistant/<id>', '/career/skills', '/career/pitch',
  '/career/do/<action>', '/career/confirm/<id>', '/career/draft/<name>',
  '/notes', '/notes/<name>', '/notes/<name>/<name>', '/notes/<name>/handover', '/notes/do/<action>',
  '/letters', '/letters/new', '/letters/<name>', '/letters/review/<id>', '/letters/do/<action>',
  '/reminders', '/reminders/new', '/reminders/<id>', '/reminders/<action>/<id>', '/reminders/do/<action>', '/learn', '/learn/<name>', '/learn/do/<action>',
  '/people', '/people/<name>', '/people/do/<action>', '/expenses', '/expenses/<name>', '/expenses/do/<action>',
  '/tasks/confirm/<id>', '/tasks/<action>/<id>',
];
const SECTIONS = ['career', 'notes', 'letters', 'reminders', 'learn', 'people', 'expenses', 'tasks'];
const OTHER = 'another page';
const slot = (s) => s.startsWith('<');

export function pageType(address) {
  const path = String(address ?? '').split(/[?#]/)[0].replace(/(?<=.)\/$/, '');
  if (!path.startsWith('/')) return OTHER;
  if (PAGES.includes(path)) return path;
  const parts = path.split('/');
  let best = null;
  let score = -1;
  for (const page of PAGES) {
    const want = page.split('/');
    if (want.length !== parts.length || !want.every((w, i) => (slot(w) ? parts[i] !== '' && (w !== '<number>' || /^\d+$/.test(parts[i])) : w === parts[i]))) continue;
    const n = want.filter((w) => !slot(w)).length;
    if (n > score) { best = page; score = n; }
  }
  return best ?? (SECTIONS.includes(parts[1]) ? `/${parts[1]}/<other>` : OTHER);
}

export const reportHref = (address) => `/report?from=${encodeURIComponent(pageType(address))}`;
