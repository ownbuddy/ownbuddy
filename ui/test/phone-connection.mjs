// A made-up connection for tests (specs/iphone.md, section 7). Nothing is run and nothing leaves this computer.
// A request "came this way" unless it says x-test-public. answers: set check, open or close to a failure code.
export const ORIGIN = 'https://made-up-mac.example';

export function createTestConnection({ origin = ORIGIN } = {}) {
  const calls = [];
  const answers = { check: null, open: null, close: null };
  const answer = (name, ...args) => {
    calls.push([name, ...args]);
    return answers[name] ? { ok: false, code: answers[name] } : { ok: true, origin };
  };
  return {
    id: 'made-up', words: {}, calls, answers,
    check: async () => answer('check'),
    open: async (port) => answer('open', port),
    close: async () => answer('close'),
    accepts: (headers) => headers['x-test-public'] === undefined,
  };
}
