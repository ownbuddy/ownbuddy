// "Hide private details": on a personal page a heading is hidden unless it is one of the app's own words listed here.
// A new page cannot leak by accident; a new fixed heading is added to this list.
import { unmarked } from './look/theirs.mjs';
import { JOB_HEADINGS } from './job-headings.mjs';

const FIXED = new Set([...JOB_HEADINGS, ...`Home|Add to calendar|Now open the file|Reminders|Tasks|Notes|Documents|Expenses|Study notes|Friends & family|People|Project|Settings|Getting ready|Today
Overdue|Due today|Due in the next 7 days|Upcoming, next 14 days|Later|No date|Done in the last 90 days|Follow-ups from Job hunt|History
Needs you|Working|Done today|Earlier|Done lately|Done points|Done for today
Ask Claude|Ask Claude about this topic|Ask about this letter|Claude’s answer|Claude asks|Claude could not do it|Claude could not finish|Claude is working on it|Claude is working on|Claude is answering|New questions from Claude|Please confirm|Nothing to confirm
Everyone|Upcoming birthdays|Time to reach out|Timeline|Gift ideas|Add a person|Birthdays by month|No people yet.
Topics|Questions and answers|Add a question|Edit question|New topic|Quiz|Review|Nothing to study yet.|Delete this question?
Discussions, newest first|Where it stands|Open points|Decisions|Recordings and transcripts|Recordings in progress|Add a note|Add a recording|Start a new topic|Delete this topic|Hand over to a new project|Steps|Handover|Preview
What it says|What to do|Add a letter|Edit letter|Delete this letter?|Letter not found
Latest|By category, against budget|Money owed|Add an expense|Add a bill|Add a reminder|Edit|I lent or borrowed|Split a bill|Delete this expense?|Stop this bill?|Delete this reminder?|What will be imported|Which column is which?|Home currency|Rates|New category|Record a payment|All square.|All rows have a category.|No expenses yet.|No recurring bills yet.
Modules|Milestone|Roadmap|Team log|Open founder inbox items
Not found|Page not found|This page could not be built|Person not found|Topic not found|Reminder not found|Nothing waiting|A friendly message|Earlier questions|Reminder question
Change before saving|Nothing due today|All modules|Keyboard shortcuts|What changes|What is happening now|Left open for you|Answer|Answers
January|February|March|April|May|June|July|August|September|October|November|December
Early projects|Personal|Moved to own project|Summary|My action points|What it is|People and roles|Open points and questions|Timeline|Assumptions|Sources`.split(/[|\n]/)]);

// The same headings with the name of another AI (ai-words.mjs), some with the Beta mark after them.
for (const name of ['Codex', 'Copilot', 'Ollama', 'the AI you chose']) {
  const Name = name[0].toUpperCase() + name.slice(1);
  for (const h of [`Ask ${name}`, `Ask ${name} about this topic`]) { FIXED.add(h); FIXED.add(`${h} Beta`); }
  for (const h of ['’s answer', ' asks', ' could not do it', ' could not finish', ' is working on it', ' is working on', ' is answering']) FIXED.add(`${Name}${h}`);
  FIXED.add(`New questions from ${name}`);
}
FIXED.add('The AI is working on');
FIXED.add('The answer of the AI you chose');

const ENTITY = { '&amp;': '&', '&#39;': "'", '&quot;': '"', '&lt;': '<', '&gt;': '>' };
const isFixed = (inner) => {
  const text = unmarked(inner).replace(/<[^>]*>/g, ' ').replace(/&(?:amp|#39|quot|lt|gt);/g, (e) => ENTITY[e]).replace(/\s+/g, ' ').trim().replace(/ (?:\(\d+\)|\d+(?: open)?)$/, '').replace(/^\d (?=[A-Z])/, '');
  return FIXED.has(text) || /^Pay a year, in [\w ]+$/.test(text) || /^Today, \w+ \d{1,2} \w+$/.test(text);
};

// Every heading of a finished page body that is not in the list gets class "private" (base.css hides those).
export const hideHeadings = (page) => page.replace(/<(h[1-6])((?:\s[^<>]*)?)>([\s\S]*?)<\/\1>/g, (all, tag, attrs, inner) => {
  if (isFixed(inner) || /\sclass="private\b/.test(attrs)) return all;
  const marked = /\sclass="/.test(attrs) ? attrs.replace(/\sclass="/, ' class="private ') : `${attrs} class="private"`;
  return `<${tag}${marked}>${inner}</${tag}>`;
});
