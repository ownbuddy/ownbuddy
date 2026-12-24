// The Career menu: [route, label, icon]. Pipeline keeps the route /career/applications.
export const CAREER_MENU = [
  ['/career', 'Today', 'today'],
  ['/career/applications', 'Pipeline', 'pipeline'],
  ['/career/inbox', 'Inbox', 'inbox'],
  ['/career/follow-ups', 'Follow-ups', 'followups'],
  ['/career/scan', 'Find jobs', 'scan'],
  ['/career/one-click', 'Apply for me', 'runs'],
  ['/career/runs', 'Runs', 'runs'],
  ['/career/analytics', 'Analytics', 'analytics'],
  ['/career/cv', 'CV', 'cv'],
  ['/career/design', 'Design', 'cv'],
  ['/career/portals', 'Portals', 'portals'],
  ['/career/documents', 'Documents', 'documents'],
  ['/career/assistant', 'Assistant', 'assistant'],
  ['/career/history', 'History', 'history'],
  ['/career/settings', 'Settings', 'settings'],
];

// The links that leave the More fold when the row has room for them, the most useful first. They are printed twice, in the
// row and in the fold; the stylesheet (container queries on .sec) shows exactly one copy, so it works without a script.
export const ROOM_LINKS = ['/career/cv', '/career/analytics', '/career/history'];
