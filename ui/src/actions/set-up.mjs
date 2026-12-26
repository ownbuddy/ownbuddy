// The set-up buttons. Each goes through the normal confirm page: what is installed, from where, and how to undo it.
// setup-start: what = claude | browser | schedule | schedule-remove. Nothing else from the request is used.
import { HttpError, one } from '../http.mjs';
import { isChanging } from '../run/jobs-exec.mjs';
import { scheduleRefusal } from '../jobs-wiring.mjs';

// The switch on Settings, "Runs by itself", changes the same schedule: one at a time.
const BUSY = 'The scan schedule is already being changed. Wait a moment, then try again.';
// A test copy, or a schedule of another copy, is never changed. Asked at the press and again at the yes.
async function scheduleNo(what, jobs) {
  if (!what.startsWith('schedule')) return '';
  const states = jobs?.testCopy ? null : await jobs?.read();
  return scheduleRefusal(jobs, states?.find((s) => s.id === 'scheduled-scan')) || (isChanging('scheduled-scan') ? BUSY : '');
}

const STEPS = {
  claude: {
    kind: 'setup-claude', back: '/getting-ready', after: '/getting-ready', anyModule: true, // needed even with Job hunt off
    sentence: 'Install Claude Code on this Mac.',
    rows: ['What: Claude Code, the helper that does the work inside Ownbuddy.',
      'From: claude.ai/install.sh, the official installer of Anthropic, the company that makes Claude.',
      'It goes into your own user folder. It takes a minute or two.',
      'It can be undone: delete the file claude in the folder .local/bin, and the folder .local/share/claude, in your home folder.'],
  },
  browser: {
    kind: 'setup-browser', back: '/career/design',
    sentence: 'Install the browser program that draws your CVs.',
    rows: ['What: Chromium, a small browser program used only to draw CVs and pictures of them.',
      'From: cdn.playwright.dev, or if that does not answer, playwright.download.prss.microsoft.com. Both are the official download servers of Playwright, a tool made by Microsoft.',
      'It needs a few hundred megabytes of disk space.',
      'It can be undone: delete the folder ms-playwright in your computer’s cache folder (on a Mac, Library, then Caches).'],
  },
  schedule: {
    kind: 'setup-schedule', back: '/career/scan?tab=scheduled',
    sentence: 'Turn on the scan schedule on this computer.',
    rows: ['What: a small background job that checks every 15 minutes whether a scan is due.',
      'From: it is part of Ownbuddy. Nothing is downloaded.',
      'Paused scans never run. Scans contact public job boards and add new roles to your Inbox.',
      'It can be undone: press Remove the schedule on the same page.'],
  },
  'schedule-remove': {
    kind: 'setup-schedule-remove', back: '/career/scan?tab=scheduled',
    sentence: 'Remove the scan schedule from this computer.',
    rows: ['What: the background job that starts due scans is removed. Your saved scans are kept.',
      'It can be undone: turn the schedule on again on the same page.'],
  },
};

function planOf(what) {
  const s = STEPS[what];
  return { sentence: s.sentence, rows: s.rows, steps: [], back: s.back, after: s.after, anyModule: s.anyModule === true, run: { kind: s.kind, params: {} } };
}

// A set-up run asked for again (Try again on Tasks): a new confirm page. Returns its address, or '' for any other kind.
export function confirmAgain(kind, plans) {
  const what = Object.keys(STEPS).find((k) => STEPS[k].kind === kind);
  return what && plans ? `/career/confirm/${plans.put({ ...planOf(what), action: 'setup-start', args: { what } })}` : '';
}

export const actions = {
  'setup-start': {
    validate(fields) {
      const what = one(fields, 'what');
      return Object.hasOwn(STEPS, what) ? { args: { what } } : { error: 'That set-up step is not known.' };
    },
    async plan({ what }, ctx) {
      const no = await scheduleNo(what, ctx?.jobs);
      if (no) throw new HttpError(409, no);
      return planOf(what);
    },
    recheck: (plan, state, ctx) => scheduleNo(String(plan.args?.what), ctx?.jobs),
  },
};
