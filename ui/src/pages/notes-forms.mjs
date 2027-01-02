// The Notes tab's forms: a new topic, a note, a recording (upload, or Record now with the browser's microphone) and the
// progress of a topic's recordings. Every form works without JavaScript; notes-record.js adds Record now and live text.
import { CANNOT, voiceState } from '../data/voice.mjs';
import { html, section, badge } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { NEW_GROUPS } from '../data/notes-write.mjs';
import { LANGUAGES } from '../actions/notes.mjs';
import { fillBox, fillState, filledClass, filledMark } from './speak.mjs';
import { aiOfTask, goesTo } from '../ai-words.mjs';
import { here, onPhone, sayHere } from '../phone/words.mjs';

const KIND = { queued: 'neutral', running: 'warn', done: 'good', failed: 'bad', cancelled: 'neutral' };
const WORDS = { queued: 'Waiting', running: 'Working', done: 'Done', failed: 'Stopped', cancelled: 'Cancelled' };
const STEP = { 'notes-transcribe': 'Turn the recording into text', 'notes-summary': 'Write the summary' };

export function newTopicForm(ctx) {
  const st = fillState(ctx, 'note-topic');
  const v = st.v;
  return section('Start a new topic', () => html`${fillBox(ctx, 'note-topic', { placeholder: 'A new topic for planning the garden party in June', submit: 'Start the topic' })}${st.note}
<form method="post" action="/notes/do/topic-new" class="stack-form">${csrfInput(ctx.csrf)}
<label for="topic-name">Name${filledMark(st, 'name')}</label><input id="topic-name" type="text" name="name" required maxlength="60" value="${v.name ?? ''}" class="${filledClass(st, 'name')}">
<label for="topic-what">What it is${filledMark(st, 'what')}</label><input id="topic-what" type="text" name="what" maxlength="200" value="${v.what ?? ''}" class="${filledClass(st, 'what')}">
<label for="topic-group">Group${filledMark(st, 'group')}</label><select id="topic-group" name="group" class="${filledClass(st, 'group')}">${NEW_GROUPS.map((g) => html`<option${g === v.group ? html` selected` : ''}>${g}</option>`)}</select>
<button class="btn btn-primary" type="submit">Start the topic</button></form>`, 'new-topic');
}

export function noteForm(ctx, folder) {
  const st = fillState(ctx, 'note-add');
  const v = st.v;
  return section('Add a note', () => html`${fillBox(ctx, 'note-add', { topic: folder, placeholder: 'Note that the club wants the website ready before the spring fair', submit: 'Add the note' })}${st.note}
<form method="post" action="/notes/do/note-add" class="stack-form">${csrfInput(ctx.csrf)}<input type="hidden" name="topic" value="${folder}">
<label for="note-title">Title (you may leave it empty)${filledMark(st, 'title')}</label><input id="note-title" type="text" name="title" maxlength="120" value="${v.title ?? ''}" class="${filledClass(st, 'title')}">
<label for="note-text">Note${filledMark(st, 'text')}</label><textarea id="note-text" name="text" rows="5" required maxlength="20000" class="${filledClass(st, 'text')}">${v.text ?? ''}</textarea>
<button class="btn btn-primary" type="submit">Add the note</button></form>`, 'add-note');
}

export function recordingForm(ctx, folder) {
  const langs = Object.entries(LANGUAGES).map(([v, l]) => html`<option value="${v}">${l}</option>`);
  if (!voiceState().works) return section('Add a recording', () => html`<p class="note">${here(CANNOT)}</p>`, 'add-recording');
  return section('Add a recording', () => html`<div id="record-panel" class="record-panel" hidden>
${onPhone() ? html`<p class="note">Record a call with this phone's microphone. When you stop, the recording goes to the form below and you confirm it. It is then kept on your Mac.</p>` : html`<p class="note">Record a call with this computer's microphone. When you stop, the recording is sent to the form below and you confirm it.</p>`}
<div class="record-buttons"><button type="button" class="btn btn-primary" data-record="start">Record</button> <button type="button" class="btn btn-secondary" data-record="stop" disabled>Stop and save</button> <span class="record-state safe" data-record="state" role="status"></span></div>
<label class="record-live"><input type="checkbox" data-record="live"> Show live text while recording</label>
<p class="note" data-record="live-note">Live text uses the browser's own speech service, which sends the sound to Apple or Google. It is off unless you tick it. The real transcript is made later on ${sayHere('this computer')}.</p>
<p class="live-text" data-record="live-out" aria-live="polite"></p>
</div>
<form id="recording-form" method="post" action="/notes/do/recording-add" enctype="multipart/form-data" class="stack-form">${csrfInput(ctx.csrf)}<input type="hidden" name="topic" value="${folder}">
<label for="rec-date">Day of the call</label><input id="rec-date" name="date" type="date" value="${ctx.today}" required>
<label for="rec-name">Short name (for example weekly call)</label><input id="rec-name" type="text" name="name" maxlength="40">
<label for="rec-lang">Language</label><select id="rec-lang" name="lang" required><option value="">Choose the language of the call</option>${langs}</select>
<label for="rec-typed">Notes you type during the call (kept with the recording)</label><textarea id="rec-typed" name="typed" rows="5" maxlength="20000"></textarea>
<textarea name="live" class="sr-only" tabindex="-1" aria-hidden="true" data-record="live-field"></textarea>
<label for="rec-file">Recording: mp3, m4a, wav, webm, mp4 or mov, up to 1 GB</label><input id="rec-file" name="file" type="file" required accept=".mp3,.m4a,.wav,.webm,.mp4,.mov,audio/*,video/mp4,video/quicktime">
<button class="btn btn-primary" type="submit">Add the recording</button></form>
<p class="note">The words are found with Whisper on ${sayHere('this computer')}; a video keeps only its sound. Then ${aiOfTask(ctx, 'notes-summary').name} writes the summary, action points and reminders into this topic.${goesTo(aiOfTask(ctx, 'notes-summary'))}</p>
<script src="/static/notes-record.js" defer></script>`, 'add-recording');
}

// The recording runs of one topic, newest first (at most 6).
export function progress(ctx, folder) {
  const list = (ctx.runs?.list?.() ?? []).filter((r) => STEP[r.kind] && r.params?.topic === folder).slice(0, 6);
  if (!list.length) return '';
  return section('Recordings in progress', () => html`<ul class="run-steps">${list.map((r) => html`<li>${badge(WORDS[r.status] ?? r.status, KIND[r.status] ?? 'neutral')} ${STEP[r.kind]} · ${r.params.base} · <a href="/career/runs/${r.id}">details</a>${r.error ? html`<p class="note">${here(r.error)}</p>` : r.message ? html`<p class="note">${r.message}</p>` : ''}</li>`)}</ul>
<p class="note">Turning a long recording into text takes a while.${voiceState().downloaded ? '' : ' The first time, the voice tool is downloaded too (about 3 GB).'} Reload this page to see where it is.</p>`);
}
