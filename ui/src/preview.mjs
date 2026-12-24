// Modules that are still a preview: not tested yet. Add a key here (learn, expenses, people, letters, reminders) to show its notice and Home badge.
// This list never reads project/ or PROJECT-MAP.md, so it also works in a friend's copy.
import { html } from './html.mjs';

export const PREVIEW_MODULES = [];
export const PREVIEW_NOTICE = 'Preview, not tested yet. This part is still in progress, and more is coming in a future update. For now you add things by telling Claude in chat, and this page shows what is saved.';

// A module can have its own wording, for parts that already work right on the page.
export const PREVIEW_NOTICES = {
  letters: 'Preview, not tested yet. Upload or paste a letter and Claude explains it, or add one by hand. You can mark letters done, edit and delete them right here. More is coming in a future update.',
  learn: 'Preview, not tested yet. Ask Claude, save questions and review them right here. More is coming in a future update.',
  people: 'Preview, not tested yet. Add people, birthdays, gift ideas and contacts right here, or say it to Claude in the box. More is coming in a future update.',
  expenses: 'Preview, not tested yet. Say or type what you spent, take a photo of a receipt, or import your bank file. Claude picks the category and you check it before saving. More is coming in a future update.',
  reminders: 'Preview, not tested yet. You can add reminders, tick them off, snooze, edit and delete them right on this page, or ask Claude in the box. More is coming in a future update.',
};

export const isPreview = (key) => PREVIEW_MODULES.includes(String(key));

// The notice for the top of a module page: only a preview module has one. What is planned next is on the /project page.
export function pageNotice(map, key) {
  if (isPreview(key)) return html`<div class="notice"><p>${PREVIEW_NOTICES[key] ?? PREVIEW_NOTICE}</p></div>`;
  return '';
}
