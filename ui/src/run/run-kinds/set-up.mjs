// The set-up run kinds, one for each button. The commands are in setup-commands.mjs; params: none.
// A failure is told in one plain sentence; a finished one in one plain sentence too.
const kind = (name, key, label, done, failed) => ({
  name,
  confirmOnly: true, // never started without its own confirm page
  lane: 'render',
  timeoutMs: 20 * 60 * 1000,
  build: () => ({ program: 'setup', key, label }),
  failMessage: () => failed,
  finalize: () => ({ message: done }),
});

export const SET_UP_KINDS = [
  kind('setup-claude', 'claude', 'Install Claude Code', 'Claude Code is installed. Next, sign in to Claude on Getting ready.',
    'Claude Code could not be installed. Check your internet connection, then try again.'),
  kind('setup-browser', 'browser', 'Install the browser program', 'The browser program is installed. CVs can be drawn now.',
    'The browser program could not be installed. Check your internet connection and free disk space, then try again.'),
  kind('setup-schedule', 'schedule', 'Turn on the scan schedule', 'The scan schedule is on. It checks every 15 minutes whether a scan is due.',
    'The scan schedule could not be turned on. Restart your computer, then try again.'),
  kind('setup-schedule-remove', 'schedule-remove', 'Remove the scan schedule', 'The scan schedule is removed. Scans run only when you start them.',
    'The scan schedule could not be removed. Restart your computer, then try again.'),
];
