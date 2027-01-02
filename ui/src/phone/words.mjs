// On a phone, "this computer" would mean the phone. These are the app's sentences a phone sees, said for a phone: the file
// or the sound goes to the Mac. Only the phone's copy of a page is changed (draw.mjs). test/phone-words.test.mjs draws the
// real pages, so a sentence changed on the Mac side and not here fails there.
const WORDS = [
  // Speak: the hint, the first time question, and (through the data attribute) the line speak.js writes while it works.
  ['The sound stays on this computer and is turned into text here.', 'The sound goes to your Mac and is turned into text there.'],
  ['Your voice stays on this computer.', 'Your voice goes to your Mac and is turned into text there.'],
  ['<div class="speak" data-speak="', '<div class="speak" data-speak-where="your Mac" data-speak="'],
  // Notes: a recording, and handing a topic over.
  ["Record a call with this computer's microphone. When you stop, the recording is sent to the form below and you confirm it.", "Record a call with this phone's microphone. When you stop, the recording goes to the form below and you confirm it. It is then kept on your Mac."],
  ['The real transcript is made later on this computer.', 'The real transcript is made later on your Mac.'],
  ['Open a new Claude session in the new project folder', 'On your Mac, open a new Claude session in the new project folder'],
  // Documents, Expenses, CV designs.
  ['The file is kept on this computer.', 'The file goes to your Mac and is kept there.'],
  ['It stays on this computer.', 'The file goes to your Mac and is kept there.'],
  ['save it in your data folder,', 'save it in your data folder on your Mac,'],
  // Ollama (Beta): its name as a receiver, and what it says when it cannot do a task.
  ['Ollama works on this computer', 'Ollama works on your Mac'],
  ['Ollama on this computer', 'Ollama on your Mac'],
  ['downloaded on this computer', 'downloaded on your Mac'],
  ['not on this computer, so', 'not on your Mac, so'],
  ['Open Settings, AI, and set up Ollama.', 'On your Mac, open Settings, AI, and set up Ollama.'],
  // Copilot: its fixed sentences (run/providers/copilot-words.mjs). A phone has no sign in button, so they say where.
  ['less than 1 GB free on this Mac', 'less than 1 GB free on your Mac'],
  ['Copilot was not found on this Mac', 'Copilot was not found on your Mac'],
  ['only the text for its task on this computer', 'only the text for its task on your Mac'],
  ['Copilot needs you to sign in again.', 'Copilot needs you to sign in again on your Mac.'],
  ['After you sign in,', 'After you sign in on your Mac,'],
];

// What the person typed stands in a text box and is sent back as it is: it is never changed.
const BOXES = /(<textarea\b[^>]*>[\s\S]*?<\/textarea>)/;
export const phoneWords = (page) => String(page).split(BOXES)
  .map((part, i) => (i % 2 ? part : WORDS.reduce((s, [mac, phone]) => s.replaceAll(mac, () => phone), part))).join('');
