// Every Job hunt box whose words go to Claude has the Speak button and a placeholder that says you can speak.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeCard } from '../src/pages/career-claude-card.mjs';
import { projectCard } from '../src/pages/career-project.mjs';
import { coverForm } from '../src/pages/career-ai-forms.mjs';

const s = (h) => String(h?.__html ?? h);
const runs = { list: () => [], get: () => null };
const speaks = (h, id) => {
  assert.match(h, new RegExp(`data-speak="${id}"`), `${id} has a Speak button`);
  assert.match(h, new RegExp(`id="${id}"[^>]*placeholder="[^"]*(?:Say it|say or type|or say it)`), `${id} hints that you can speak`);
};

test('application Claude card: interview note, offer wish and message note can be spoken', () => {
  const h = s(claudeCard({ num: 7, company: 'Acme', role: 'Engineer', status: 'Offer' }, { csrf: 'tok', runs, query: new URLSearchParams(), dataDir: '/nowhere' }));
  for (const id of ['cc-note', 'offer-note', 'msg-note']) speaks(h, id);
  assert.match(h, /data-speak="cc-note"[\s\S]*?Prepare for interview<\/button>/, 'the submit button sits in the Speak row');
  assert.doesNotMatch(h, /data-speak="offer-text"/, 'the pasted offer stays paste only');
});

test('project from a link and the four cover letter questions can be spoken', () => {
  speaks(s(projectCard({ csrf: 'tok', runs, query: new URLSearchParams() })), 'project-source');
  const cover = s(coverForm({ num: 7 }, { csrf: 'tok' }));
  for (const q of ['why', 'problem', 'approach']) speaks(cover, `cover-7-${q}`);
  assert.doesNotMatch(cover, /data-speak-act="auto" checked/, 'four questions: never sent on the first stop');
});

test('research, course check, cold pitch and the Ask boxes hint that you can speak', async () => {
  const { researchForm } = await import('../src/pages/career-ai-forms.mjs');
  const { trainingCard } = await import('../src/pages/career-training.mjs');
  const { fillBox } = await import('../src/pages/speak.mjs');
  speaks(s(researchForm({ csrf: 'tok' })), 'research-target');
  speaks(s(trainingCard({ csrf: 'tok', runs, query: new URLSearchParams() })), 'training-course');
  const fill = s(fillBox({ csrf: 'tok', query: new URLSearchParams() }, 'note-topic', { placeholder: 'Twelve fifty at Bakery Sun' }));
  assert.match(fill, /placeholder="Say it or type it\. For example: Twelve fifty at Bakery Sun"/);
});
