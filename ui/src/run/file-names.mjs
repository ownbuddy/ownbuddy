// The plain names of the files a task sends, for people: the run page and the "too long" message. Never used for a path.
const NAMES = Object.freeze({
  'cv.md': 'Your CV', 'article-digest.md': 'Your proof points', 'config/profile.yml': 'Your profile',
  'modes/_profile.md': 'Your targeting notes', 'modes/_custom.md': 'Your house rules', 'voice-dna.md': 'Your writing voice notes',
  'interview-prep/story-bank.md': 'Your story bank', 'data/applications.md': 'Your job tracker', 'applications.md': 'Your job tracker',
  'data/status-log.md': 'Your status log', 'data/blacklist.md': 'Your do-not-apply list', 'data/career-profile.yml': 'Your career facts',
});

export function plainName(name) {
  const n = String(name ?? '');
  if (Object.hasOwn(NAMES, n)) return NAMES[n];
  const report = /^reports\/(\d{1,9})-/.exec(n);
  if (report) return `Job report ${Number(report[1])}`;
  if (n.startsWith('interview-prep/')) return 'Your interview prep note';
  return n.startsWith('modes/') ? 'Ownbuddy\' own instructions' : 'Another file of yours';
}

// [[file name, size]] -> [[plain name, size]]: each plain name once, the sizes added up, the largest first.
export function plainList(sizes) {
  const sum = new Map();
  for (const [name, size] of sizes) sum.set(plainName(name), (sum.get(plainName(name)) ?? 0) + size);
  return [...sum].sort((a, b) => b[1] - a[1]);
}
