// A made-up connection for tests (specs/iphone.md, section 7). Nothing is run and nothing leaves this computer.
// A request "came this way" unless it says x-test-public. answers: set check, open or close to a failure code.
export const ORIGIN = 'https://made-up-mac.example';

// Made-up words in the shape a connection gives them.
export const WORDS = {
  step: {
    title: 'Connect your Mac and iPhone',
    text: 'This uses Made-up Link, a free program from another company. It makes a private, locked path between your own devices.',
    steps: ['Install Made-up Link on this Mac from made-up.example.', 'Install Made-up Link on your iPhone from the App Store.',
      'Sign in on both with the same account.', 'In Made-up Link on the web, turn on HTTPS certificates. This lets your iPhone check that it is really talking to your Mac.'],
    note: 'The Made-up Link company learns your sign-in email and the names of your devices.',
  },
  failures: {
    missing: ['Made-up Link is not on this Mac yet.', 'Install it from made-up.example, sign in, then press Check again.'],
    'signed-out': ['Made-up Link is signed out.', 'Open Made-up Link from the top of your screen and sign in. Then press Check again.'],
    off: ['Made-up Link is switched off.', 'Open Made-up Link and switch it on. Then press Check again.'],
    'no-certificate': ['One setting is missing.', 'In Made-up Link on the web, open DNS and turn on HTTPS certificates. Then press Check again.'],
    public: ['This connection is open to the whole internet.', 'Ownbuddy does not allow that. In Made-up Link, turn off the public link. Then press Check again.'],
  },
  offNote: 'You can also switch off Made-up Link if you use it for nothing else.',
};

// origin and at may be changed while a test runs. publishesName: the door asks before the name goes public.
// answers.left goes with a failed open: our entry could not be taken away again. true: it is at the port asked for;
// a number: at that port; 'unknown': it cannot be told.
export function createTestConnection({ origin = ORIGIN, publishesName = false } = {}) {
  const calls = [];
  const answers = { check: null, open: null, close: null, left: false };
  const made = {
    id: 'made-up', words: WORDS, publishesName, origin, at: null, calls, answers,
    check: async (port) => answer('check', port),
    open: async (port, was, origin) => answer('open', port, was, origin),
    close: async (port) => answer('close', port),
    accepts: (headers) => headers['x-test-public'] === undefined,
  };
  function answer(name, ...args) {
    calls.push([name, ...args.filter((a) => a !== undefined)]);
    const code = answers[name];
    const named = name !== 'close' && (!code || (name === 'check' && code === 'no-certificate')) ? { origin: made.origin } : {};
    if (!code) return { ok: true, ...named, ...(made.at && name === 'check' ? { at: made.at } : {}) };
    return { ok: false, code, ...named, ...(name === 'open' && answers.left ? { left: answers.left === true ? args[0] : answers.left } : {}) };
  }
  return made;
}
