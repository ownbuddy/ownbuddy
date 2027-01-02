// The Notes tab's actions: add a note, start a topic, add a recording. Same shape as the career actions:
// validate(fields, ctx) -> { args } | { error }; plan(args, ctx) -> what the confirm page says; confirmed(plan, ctx) -> { redirect };
// cancel(plan) for a plan that holds a file. Nothing is written before the founder confirms.
import { CANNOT, FIRST_TIME, voiceState } from '../data/voice.mjs';
import { HttpError, one } from '../http.mjs';
import { NOTE_ID, changeNote, deleteEntry, deleteTopic } from '../data/notes-edit.mjs';
import { readTopic, readIndex, TOPIC } from '../data/notes.mjs';
import { nameSlug } from '../data/name-slug.mjs';
import { addNote, newTopic, setStatus, placeRecording, dropUpload, slugOf, bodyText, cell, NEW_GROUPS, RESERVED, DAY } from '../data/notes-write.mjs';
import { aiOfTask, aiWords, goesTo } from '../ai-words.mjs';
import { here } from '../phone/words.mjs';

export const AUDIO_EXT = /\.(mp3|m4a|wav|mp4|mov|webm)$/i;
export const LANGUAGES = Object.freeze({ en: 'English', de: 'German', fr: 'French', es: 'Spanish', tr: 'Turkish', ar: 'Arabic', hi: 'Hindi', ta: 'Tamil and English', auto: 'Another language' });
const MAX_TEXT = 20000;

const topicOf = (fields, ctx) => {
  const folder = one(fields, 'topic');
  return TOPIC.test(folder) ? readTopic(ctx.dataDir, folder) : null;
};
const noteOf = (fields, ctx) => {
  const t = topicOf(fields, ctx);
  const id = one(fields, 'note');
  const n = NOTE_ID.test(id) ? t?.timeline.find((x) => x.noteId === id) : null;
  return n ? { folder: t.folder, name: t.name, id, old: n.title } : { error: 'This note was changed or removed in the meantime. Open the topic again.' };
};
const done = (ok, redirect) => {
  if (!ok) throw new HttpError(409, 'This was changed or removed in the meantime, so nothing was done. Open Notes again.');
  return { redirect };
};
const BIN = 'The files are kept in the folder data/notes/_deleted on this computer, until you empty it.';
const megabytes = (n) => `${Math.max(0.1, Math.round(n / 104857.6) / 10)} MB`;

export const NOTE_ACTIONS = Object.freeze({
  'note-add': {
    validate(fields, ctx) {
      const t = topicOf(fields, ctx);
      if (!t) return { error: 'This topic is not known.' };
      const text = bodyText(one(fields, 'text'));
      if (!text) return { error: 'Write the note first.' };
      if (text.length > MAX_TEXT) return { error: `The note is too long (the limit is ${MAX_TEXT} characters).` };
      return { args: { folder: t.folder, name: t.name, title: cell(one(fields, 'title'), 120), text } };
    },
    plan(a, ctx) {
      return { sentence: `Add a note to ${a.name}.`, rows: [`Date: ${ctx.today}`, `Title: ${a.title || 'Note'}`, `Text: ${a.text.length} characters`], back: `/notes/${a.folder}` };
    },
    confirmed(plan, ctx) {
      const { folder, title, text } = plan.args;
      addNote(ctx.dataDir, folder, { date: ctx.today, title, text });
      return { redirect: `/notes/${folder}` };
    },
  },
  'note-edit': {
    validate(fields, ctx) {
      const f = noteOf(fields, ctx);
      if (f.error) return f;
      const text = String(one(fields, 'text') ?? '').trim();
      if (!text) return { error: 'The note is empty. To remove it, use Delete.' };
      if (text.length > MAX_TEXT) return { error: `The note is too long (the limit is ${MAX_TEXT} characters).` };
      return { args: { ...f, title: cell(one(fields, 'title'), 120) || 'Note', text } };
    },
    plan(a) {
      return { sentence: `Change the note "${a.old}" in ${a.name}.`, rows: [`Title: ${a.title}`, `Text: ${a.text.length} characters`], back: `/notes/${a.folder}` };
    },
    confirmed(plan, ctx) {
      const { folder, id, title, text } = plan.args;
      return done(changeNote(ctx.dataDir, folder, id, { title, text }), `/notes/${folder}`);
    },
  },
  'note-delete': {
    validate(fields, ctx) {
      const f = noteOf(fields, ctx);
      return f.error ? f : { args: f };
    },
    plan(a) {
      return { sentence: `Delete the note "${a.old}" from ${a.name}.`, rows: ['The text leaves the app.', here(BIN)], back: `/notes/${a.folder}` };
    },
    confirmed(plan, ctx) { return done(changeNote(ctx.dataDir, plan.args.folder, plan.args.id, null), `/notes/${plan.args.folder}`); },
  },
  'entry-delete': {
    validate(fields, ctx) {
      const t = topicOf(fields, ctx);
      const e = t?.timeline.find((x) => x.id && x.id === one(fields, 'entry'));
      return e ? { args: { folder: t.folder, name: t.name, id: e.id, title: e.title } } : { error: 'This is not there any more.' };
    },
    plan(a) {
      return { sentence: `Delete "${a.title}" from ${a.name}.`, rows: ['Its text and its recording leave the app.', here(BIN)], back: `/notes/${a.folder}/${a.id}` };
    },
    confirmed(plan, ctx) { return done(deleteEntry(ctx.dataDir, plan.args.folder, plan.args.id), `/notes/${plan.args.folder}`); },
  },
  'topic-delete': {
    validate(fields, ctx) {
      const t = topicOf(fields, ctx);
      return t ? { args: { folder: t.folder, name: t.name, count: t.timeline.length } } : { error: 'This topic is not known.' };
    },
    plan(a) {
      return { sentence: `Delete the topic ${a.name}.`, rows: [`It holds ${a.count} ${a.count === 1 ? 'note or call' : 'notes and calls'}. All of it leaves the app.`, here(BIN)], back: `/notes/${a.folder}` };
    },
    confirmed(plan, ctx) { return done(deleteTopic(ctx.dataDir, plan.args.folder), '/notes'); },
  },
  'topic-moved': {
    validate(fields, ctx) {
      const t = topicOf(fields, ctx);
      return t ? { args: { folder: t.folder, name: t.name, back: one(fields, 'to') === 'back' } } : { error: 'This topic is not known.' };
    },
    plan(a) {
      return { sentence: a.back ? `Move ${a.name} back to your topics.` : `Mark ${a.name} as handed over.`, rows: [a.back ? 'It shows with your other topics again.' : 'It moves to "Moved to own project". All its notes stay, and you can move it back.'], back: `/notes/${a.folder}/handover` };
    },
    confirmed(plan, ctx) { setStatus(ctx.dataDir, plan.args.folder, plan.args.back ? 'Discussing' : 'Handed over'); return { redirect: `/notes/${plan.args.folder}` }; },
  },
  'topic-new': {
    validate(fields, ctx) {
      const name = cell(one(fields, 'name'), 60);
      const folder = nameSlug(name);
      if (!name || !TOPIC.test(folder)) return { error: 'Give the topic a name with at least one letter or digit.' };
      if (RESERVED.includes(folder) || (readIndex(ctx.dataDir) ?? []).some((r) => r.folder === folder)) return { error: 'A topic with this name is already there. Pick another name.' };
      const group = one(fields, 'group');
      return { args: { name, folder, what: cell(one(fields, 'what')), group: NEW_GROUPS.includes(group) ? group : NEW_GROUPS[0] } };
    },
    plan(a) {
      return { sentence: `Start a new topic called ${a.name}.`, rows: [`Group: ${a.group}`, `What it is: ${a.what || 'not given'}`, here('A folder, its notes file and a row in the topic list are made on this computer.')], back: '/notes' };
    },
    confirmed(plan, ctx) {
      const folder = newTopic(ctx.dataDir, { ...plan.args, today: ctx.today });
      return { redirect: `/notes/${folder}` };
    },
  },
  'recording-add': {
    upload: true, // the file arrives through the streaming upload; ctx.file is { filename, path, size }
    validate(fields, ctx) {
      const t = topicOf(fields, ctx);
      if (!t) return { error: 'This topic is not known.' };
      if (!voiceState().works) return { error: here(CANNOT) };
      const f = ctx.file;
      if (!f || !f.size) return { error: 'Choose a recording first, or record one.' };
      const ext = AUDIO_EXT.exec(f.filename)?.[1]?.toLowerCase();
      if (!ext) return { error: 'Only mp3, m4a, wav, webm, mp4 and mov files can be added.' };
      const date = one(fields, 'date') || ctx.today;
      if (!DAY.test(date)) return { error: 'The date of the call is not a date.' };
      const lang = one(fields, 'lang');
      if (!Object.hasOwn(LANGUAGES, lang)) return { error: 'Pick the language of the call.' };
      const typed = bodyText(one(fields, 'typed')).slice(0, MAX_TEXT);
      const live = bodyText(one(fields, 'live')).slice(0, 60000);
      return { args: { folder: t.folder, name: t.name, date, ext, lang, short: slugOf(one(fields, 'name'), 40) || 'call', typed, live, filename: cell(f.filename.split(/[\\/]/).pop(), 100), size: f.size } };
    },
    plan(a, ctx) {
      const ai = aiOfTask(ctx, 'notes-summary');
      a.ai = ai.id; // the AI this confirm page names
      return {
        sentence: `Save this recording to ${a.name}, turn it into text on ${here('this computer')}, then let ${ai.name} write the summary, action points and reminders into the topic.`,
        rows: [`File: ${a.filename} (${megabytes(a.size)})`, `Day of the call: ${a.date}`, `Language: ${LANGUAGES[a.lang]}`,
          ...(a.typed ? [`Your typed notes: ${a.typed.length} characters`] : []),
          ...(/^(mp4|mov)$/.test(a.ext) ? ['A video: only its sound is kept.'] : []),
          here('The words are found by Whisper on this computer. Nothing is uploaded for that step.'),
          ...(voiceState().downloaded ? [] : [here(FIRST_TIME)]),
          `${ai.Name} then reads only the transcript and your typed notes (no files, no web) and the app writes its summary into this topic.${goesTo(ai)}`],
        file: ctx.file.path, back: `/notes/${a.folder}`,
      };
    },
    cancel(plan, ctx) { dropUpload(ctx.dataDir, plan.file); },
    confirmed(plan, ctx) {
      const a = plan.args;
      const now = ctx.runs?.check?.('notes-summary', { topic: a.folder });
      if (now?.ai && !now.error && now.ai.id !== a.ai) throw new HttpError(409, `This task now goes to ${aiWords(now.ai.id).name}. Nothing was sent, and the recording was not kept. Add it again.`);
      const base = placeRecording(ctx.dataDir, a.folder, plan.file, { date: a.date, short: a.short, ext: a.ext, typed: a.typed, live: a.live });
      if (!base) return { redirect: `/notes/${a.folder}` };
      ctx.runs?.start('notes-transcribe', { topic: a.folder, base, file: `${base}.${a.ext}`, lang: a.lang, date: a.date });
      return { redirect: `/notes/${a.folder}` };
    },
  },
});
