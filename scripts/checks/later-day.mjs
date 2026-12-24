// Loaded first into every test process of the GitHub-like run: the clock shows 40 days later.
// A test with a typed-in date passes on the day it is written and fails on GitHub some days later;
// with this it fails at once, on the owner's computer.
const Real = globalThis.Date;
const AHEAD = 40 * 24 * 60 * 60 * 1000;
globalThis.Date = class Date extends Real {
  constructor(...args) { if (args.length) super(...args); else super(Real.now() + AHEAD); }

  static now() { return Real.now() + AHEAD; }
};
