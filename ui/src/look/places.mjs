// The five Job hunt places of the new look and the pages each one holds. Addresses are the ones the app already has.
export const PLACES = Object.freeze([
  { key: 'next', label: 'Next up', icon: 'today', pages: [['/career', 'Next up']] },
  { key: 'find', label: 'Find jobs', icon: 'scan', pages: [['/career/inbox', 'Fresh for you'], ['/career/scan', 'Search'], ['/career/scan?tab=scheduled', 'Automatic searches'], ['/career/portals', 'Job sites'], ['/career/pitch', 'Pitch a company']], also: ['/career/paste'] },
  { key: 'jobs', label: 'My jobs', icon: 'pipeline', pages: [['/career/applications', 'All jobs'], ['/career/follow-ups', 'Check-ins'], ['/career/one-click', 'Fill forms for me']], also: ['/career/compare', '/career/selection', '/career/apply-helper'] },
  { key: 'cv', label: 'My CV', icon: 'cv', pages: [['/career/cv', 'My CV'], ['/career/design', 'Look'], ['/career/skills', 'Skills'], ['/career/documents', 'Files']] },
  { key: 'insights', label: 'Insights', icon: 'analytics', pages: [['/career/analytics', 'Insights'], ['/career/history', 'What changed']], also: ['/career/actions'] },
]);

// Tasks holds the list of Claude runs as well.
export const TASK_PAGES = Object.freeze([['/tasks', 'Tasks'], ['/career/runs', 'Claude runs']]);

export const under = (href, path) => path === href || (href !== '/career' && path.startsWith(`${href}/`));

// The place a Job hunt address belongs to, or null (Ask, Preferences, Tasks and addresses no place names).
export function placeOf(path) {
  return PLACES.find((p) => [...p.pages.map(([h]) => h), ...(p.also ?? [])].some((h) => under(h, path))) ?? null;
}
