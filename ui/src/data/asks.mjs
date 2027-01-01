// What the person asked Claude, read from the saved runs (no storage of its own): which runs are a conversation, the
// person's own words, a plain title for every run, and which tab and item a question belongs to. Pure.

// The result page name of each Job hunt helper -> its run kind.
export const HELPER_PAGES = Object.freeze({ prep: 'interview-prep', message: 'outreach-draft', offer: 'offer-help' });

// A run of one of these holds words the person typed or said. They are never removed just because there are many runs.
export const CONVERSATION_KINDS = new Set(['reminder-draft', 'interview-draft', 'expense-ask', 'people-ask', 'learn-ask', 'letter-ask', 'letter-read',
  'notes-ask', 'notes-sum', 'interview-prep', 'outreach-draft', 'offer-help', 'assistant', 'cv-rewrite', 'profile-update']);

// A plain name for every kind, for a run that has no label of its own yet.
const NAMES = {
  evaluate: 'Score a job', pdf: 'Make your CV file', cover: 'Write a cover letter', research: 'Research a company', 'cv-ingest': 'Read your CV',
  'scan-free': 'Search job boards', 'scan-companies': 'Search your companies', 'ai-search': 'Search for jobs', 'scheduled-run': 'Scheduled job search', 'scheduled-due': 'Scheduled job search',
  'cv-rewrite': 'Rewrite a line of your CV', 'apply-read': 'Read an application form', 'apply-prefill': 'Prepare form answers', 'apply-fill': 'Fill in a form',
  'apply-drive': 'Fill in a form', 'portal-check': 'Check job boards', 'portal-find': 'Find job boards', assistant: 'Assistant',
  'employer-check': 'Check an employer', 'claude-check': 'Check Claude', 'codex-check': 'Test Codex', 'copilot-check': 'Test Copilot', 'ollama-look': 'Look for Ollama', 'ollama-check': 'Test Ollama', 'notes-transcribe': 'Turn a recording into text',
  'notes-summary': 'Summarise a recording', 'reminder-draft': 'Reminders', 'interview-draft': 'Add an interview', 'morning-brief': 'Write the Today card', 'letter-read': 'Read a letter',
  'letter-ask': 'Documents', 'notes-ask': 'Notes', 'notes-sum': 'Summarise a topic', 'interview-prep': 'Prepare for interview',
  'outreach-draft': 'Write a message', 'offer-help': 'Help with an offer', 'expense-ask': 'Expenses', 'people-ask': 'Friends & family',
  'learn-ask': 'Study notes', 'profile-update': 'Update your profile', 'speak-transcribe': 'Turn speech into text', 'form-fill': 'Fill in a form',
  'company-ideas': 'Company ideas', 'search-advice': 'Search advice', pitch: 'Your pitch', 'pitch-research': 'Pitch research',
  'pitch-write': 'Write your pitch', 'project-read': 'Read a project', 'training-check': 'Check a course', 'setup-claude': 'Install Claude Code',
  'setup-browser': 'Install the browser program', backup: 'Backup', restore: 'Put files back', 'setup-schedule': 'Turn on the scan schedule', 'setup-schedule-remove': 'Turn off the scan schedule',
};
export const plainName = (kind) => (Object.hasOwn(NAMES, kind) ? NAMES[kind] : 'Claude task');

const hostOf = (url) => { try { return new URL(String(url)).hostname.replace(/^www\./, ''); } catch { return ''; } };
const first = (s) => String(s ?? '').split('\n').map((l) => l.trim()).find(Boolean) ?? '';
export const shorten = (s, max = 90) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const withNote = (start, note) => (first(note) ? `${start}: ${first(note)}` : start);

// The person's own words for a run, or a plain sentence for what they pressed. '' when they said nothing.
export function wordsOf(run) {
  const p = run?.params ?? {};
  switch (run?.kind) {
    case 'reminder-draft': case 'interview-draft': case 'people-ask': return first(p.text);
    case 'expense-ask': {
      const n = Array.isArray(p.receipts) ? p.receipts.length : 0;
      if (p.mode === 'message') return `A message for ${p.person || 'someone'}`;
      return first(p.text) || (n ? (n === 1 ? 'A receipt' : `${n} receipts`) : '');
    }
    case 'learn-ask': return first(p.one?.q ?? p.text);
    case 'letter-ask': case 'notes-ask': return first(p.question);
    case 'letter-read': return p.filename ? `Read the letter ${p.filename}` : first(p.text) || 'Read a letter';
    case 'notes-sum': return 'Summarise this topic';
    case 'interview-prep': return withNote('Interview prep', p.note);
    case 'outreach-draft': return withNote(p.name ? `Message to ${p.name}` : 'Message draft', p.note);
    case 'offer-help': return withNote('Help with an offer', p.note);
    case 'assistant': case 'profile-update': return first(p.message ?? p.note);
    case 'cv-rewrite': return first(p.instruction);
    case 'evaluate': return first(p.posting) || hostOf(p.url);
    default: return '';
  }
}

export const SCORING = 'Evaluate a posting'; // the label of a scoring run; its end adds the company and the role
export const FETCHING = 'Fetch the posting text, then evaluate it'; // the step before it, when a link was given
// The title of a run in Tasks and on its own page. A kind name is never shown.
export function titleOf(run) {
  const words = wordsOf(run);
  // Until its score is there, a job is told apart by its site or the first words of its text.
  if (run?.kind === 'evaluate' && [SCORING, FETCHING].includes(run.label) && words) return `${run.label}: ${shorten(words, 80)}`;
  if (run?.label && run.label !== run.kind) return run.label;
  if (words.startsWith(plainName(run?.kind))) return shorten(words, 110);
  return words ? `${plainName(run?.kind)}: ${shorten(words, 80)}` : plainName(run?.kind);
}

// Does this question belong to one item? saved: (file) => what the run saved, read only when the question itself does not say.
export function belongsTo(run, tab, item, saved = () => null) {
  const result = () => saved('result.json');
  const p = run.params ?? {};
  if (tab === 'notes') return p.topic === item;
  if (tab === 'letters') return p.id === item || (run.kind === 'letter-read' && saved('saved.json')?.letter === item);
  if (tab === 'learn') {
    if (p.topic === item || p.one?.topic === item) return true;
    const r = result();
    return r?.quiz?.topic === item || r?.answer?.topic === item;
  }
  if (tab === 'people') {
    if (p.person === item) return true;
    const r = result();
    return r?.person === item || r?.change?.person === item;
  }
  if (tab === 'career') return String(p.n ?? '') === item || new RegExp(`^/career/applications/${Number(item)}(?:/|$)`).test(String(p.page ?? ''));
  return false;
}

// Never removed only because there are many runs: a conversation, and anything that still waits for the person's yes.
export const keptRun = (run) => !!run && (CONVERSATION_KINDS.has(run.kind) || !!(run.hasProposal && !run.appliedLogId));
