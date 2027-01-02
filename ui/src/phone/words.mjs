// On a phone, "this computer" would mean the phone, and there is no sign in button. These are the app's own sentences,
// said for a phone. Only the app's words go through here, one sentence at a time where it is written: never a finished
// page, and never anything the person typed or saved. On the Mac every call gives back exactly what it was given.
import { app } from '../html.mjs';
import { fromPhone } from './request.mjs';

const WORDS = [
  // Speak and Notes recordings.
  ['The sound stays on this computer and is turned into text here.', 'The sound goes to your Mac and is turned into text there.'],
  ['Your voice stays on this computer.', 'Your voice goes to your Mac and is turned into text there.'],
  ['Open a new Claude session in the new project folder', 'On your Mac, open a new Claude session in the new project folder'],
  // Documents, Expenses, CV designs.
  ['The file is kept on this computer.', 'The file goes to your Mac and is kept there.'],
  ['It stays on this computer.', 'The file goes to your Mac and is kept there.'],
  ['save it in your data folder,', 'save it in your data folder on your Mac,'],
  ['Open Settings, AI, and set up Ollama.', 'On your Mac, open Settings, AI, and set up Ollama.'],
  // The paste box: a phone only has a job scored.
  ['Ownbuddy finds the match, writes the CV and letter and fills the form. You press Submit yourself.', 'Ownbuddy finds the match. Applying is done on your Mac.'],
  ['One link scores the job, makes the CV and cover letter and fills the form. You check it and click Submit yourself.', 'One link scores the job. Applying is done on your Mac.'],
  // Signing in happens on the Mac.
  ['Press Sign in to Claude, then try again.', 'Sign in on your Mac, then try again.'],
  ['Press Sign in to Codex, then try again.', 'Sign in on your Mac, then try again.'],
  ['Sign in to Codex, then try again.', 'Sign in to Codex on your Mac, then try again.'],
  ['Sign in with your ChatGPT account.', 'Sign in with your ChatGPT account on your Mac.'],
  ['needs you to sign in again.', 'needs you to sign in again on your Mac.'],
  ['After you sign in,', 'After you sign in on your Mac,'],
  ['Sign in yourself in the window that opens.', 'On your Mac, open this job and sign in there.'],
  ['Sign in yourself in the window that opened, then go to the form there.', 'On your Mac, sign in in the window that opened, then go to the form there.'],
];
const MACHINE = /\bthis (?:computer|Mac)\b/g; // every other one

export const onPhone = () => Boolean(fromPhone.getStore());
// text: a sentence of the app. The Mac gets the same value back.
export const here = (text) => (onPhone() && text
  ? WORDS.reduce((s, [mac, phone]) => s.replaceAll(mac, () => phone), String(text)).replace(MACHINE, 'your Mac')
  : text);
// The same for words written straight into a page: sayHere(...) inside html``, for a literal without quotes or digits
// (it is escaped like any value, so the Mac's page keeps its bytes).
export const sayHere = (literal) => app(here(literal));
// A task's name. Only the two turning-sound-into-text tasks name the computer; other names hold the person's own words.
export const taskName = (run, name = run.label) => (String(run.kind).endsWith('-transcribe') ? here(name) : name);
