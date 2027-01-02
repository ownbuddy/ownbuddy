// The Notes tab: topics by group, one topic page (where it stands, dated timeline), one call or note,
// and the handover text for a new project. The forms to add (notes-forms.mjs) post to the notes actions (notes-wiring.mjs).
import { askedCard } from './asked-card.mjs';
import { html, section, table, badge, empty } from '../html.mjs';
import { pageHeader, buttonLink, copyBlock } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { renderMarkdown } from '../md.mjs';
import { longDate } from '../dates.mjs';
import { NOTE_TOPIC, NOTE_ENTRY, NOTE_HANDOVER } from '../routes.mjs';
import { readIndex, readTopic, readEntry, buildHandover, GROUPS } from '../data/notes.mjs';
import { newTopicForm, noteForm, recordingForm, progress } from './notes-forms.mjs';
import { askBox, openPoints, changeNote, summariseButton } from './notes-topic-parts.mjs';
import { readPoints } from '../data/notes-points.mjs';
import { aiOfTask, goesTo } from '../ai-words.mjs';
import { here, sayHere } from '../phone/words.mjs';

const TITLE = 'Notes';
const kindOf = (status) => (/handed over|moved/i.test(status) ? 'good' : /idea/i.test(status) ? 'neutral' : 'warn');
const day = (d) => { try { return longDate(d); } catch { return d; } };
const notFound = () => ({ status: 404, title: 'Not found', body: html`${pageHeader({ title: 'Topic not found', back: ['/notes', 'Notes'] })}${empty('There is no topic here. Check the name in the address.')}` });

export function render(ctx) {
  const rows = readIndex(ctx.dataDir);
  const head = pageHeader({ title: TITLE, sub: here('Every topic you talk about, in one place. Kept on this computer only.') });
  if (!rows || !rows.length) return { title: TITLE, body: html`${head}${empty('No topics yet. Start one below.')}${newTopicForm(ctx)}${askedCard(ctx, 'notes')}` };
  const q = String(ctx.query?.get?.('q') ?? '').trim().toLowerCase();
  const hit = (r) => !q || `${r.name} ${r.what}`.toLowerCase().includes(q);
  const groups = [...GROUPS, ...new Set(rows.map((r) => r.group).filter((g) => !GROUPS.includes(g)))];
  const search = html`<form class="filters" method="get" action="/notes" role="search"><label class="sr-only" for="q">Find a topic</label><input id="q" name="q" type="search" value="${q}" placeholder="Find a topic"> <button class="btn btn-secondary" type="submit">Find</button></form>`;
  const blocks = groups.map((g) => {
    const list = rows.filter((r) => r.group === g && hit(r));
    if (!list.length) return '';
    return section(`${g} (${list.length})`, () => table(['Topic', 'What it is', 'Status', 'Last note', String(aiOfTask(ctx, 'notes-sum').Name)],
      list.map((r) => [html`<a class="note-topic" href="/notes/${r.folder}">${r.name}</a>`, r.what, badge(r.status, kindOf(r.status)), r.last, summariseButton(ctx, r.folder, html`Summarise<span class="sr-only"> ${r.name}</span>`, 'btn-sm btn-secondary', { where: false })])));
  });
  const none = rows.some(hit) ? '' : empty('No topic matches.');
  const sent = goesTo(aiOfTask(ctx, 'notes-sum'));
  return { title: TITLE, body: html`${head}${search}${sent ? html`<p class="note">Summarise:${sent}</p>` : ''}${blocks}${none}${newTopicForm(ctx)}${askedCard(ctx, 'notes')}` };
}

const topicField = (ctx, t) => html`${csrfInput(ctx.csrf)}<input type="hidden" name="topic" value="${t.folder}">`;

// The whole note, with its own form to change it and a button to delete it. Both ask for a yes first.
function noteTools(ctx, t, e) {
  const id = `n-${e.noteId}`;
  const field = html`${topicField(ctx, t)}<input type="hidden" name="note" value="${e.noteId}">`;
  return html`<details class="fold"><summary>Read, edit or delete<span class="sr-only"> ${e.title}</span></summary><div class="md">${renderMarkdown(e.body, { headingOffset: 2 })}</div>
<form method="post" action="/notes/do/note-edit" class="stack-form">${field}<label for="${id}-t">Title</label><input id="${id}-t" type="text" name="title" maxlength="120" value="${e.title}">
<label for="${id}-b">Note</label><textarea id="${id}-b" name="text" rows="6" required maxlength="20000">${e.body}</textarea><button class="btn btn-primary" type="submit">Save the change</button></form>
<form method="post" action="/notes/do/note-delete" class="inline-form">${field}<button class="btn btn-quiet btn-danger" type="submit">Delete this note</button></form></details>`;
}

function timeline(ctx, t) {
  if (!t.timeline.length) return empty('No calls or notes yet.');
  return html`<ol class="timeline">${t.timeline.map((e) => {
    const c = e.counts ?? {};
    const facts = [c.actions ? `${c.actions} action points` : '', c.decisions ? `${c.decisions} decisions` : '', c.unclear ? `${c.unclear} unclear parts` : ''].filter(Boolean).join(' · ');
    const title = e.id ? html`<a href="/notes/${t.folder}/${e.id}">${e.title}</a>` : e.title;
    return html`<li><p class="note"><time datetime="${e.date}">${day(e.date)}</time> ${badge(e.kind, e.kind === 'Call' ? 'good' : 'neutral')}</p><p><strong>${title}</strong></p>${e.summary ? html`<p>${e.summary}</p>` : ''}${facts ? html`<p class="note">${facts}</p>` : ''}${e.noteId ? noteTools(ctx, t, e) : ''}</li>`;
  })}</ol>`;
}

export function renderTopic(ctx) {
  const t = readTopic(ctx.dataDir, ctx.params.topic);
  if (!t) return notFound();
  const md = (s) => (String(s).trim() ? renderMarkdown(s, { headingOffset: 1 }) : empty('Nothing noted yet.'));
  const actions = html`${summariseButton(ctx, t.folder, 'Summarise this topic', 'btn-primary')} ${buttonLink('#add-note', 'Add a note')} ${buttonLink('#add-recording', 'Add a recording')} ${buttonLink(`/notes/${t.folder}/handover`, 'Hand over to a new project')}`;
  const points = readPoints(t.text);
  const sub = html`${badge(t.status, kindOf(t.status))} ${t.what}${t.last ? ` · last note ${t.last}` : ''}`;
  return {
    title: t.name,
    body: html`${pageHeader({ title: t.name, sub, actions, back: ['/notes', `Notes · ${t.group}`] })}
${changeNote(ctx, t, points)}
${progress(ctx, t.folder)}
<div class="doc-two"><div>${askBox(ctx, t)}${openPoints(ctx, t, points)}</div><aside class="card doc-side"><h2>Where it stands</h2>${md(t.stands)}</aside></div>
${section('Discussions, newest first', () => timeline(ctx, t))}
${t.decisions.trim() ? section('Decisions', () => md(t.decisions)) : ''}
${section('People', () => md(t.people))}
${t.other.map((s) => section(s.title, () => md(s.body)))}
${section('Recordings and transcripts', () => (t.recordings.length ? html`<ul>${t.recordings.map((f) => html`<li>${f}</li>`)}</ul><p class="note">Kept in the topic's recordings folder on ${sayHere('this computer')}.</p>` : empty('None.')))}
${noteForm(ctx, t.folder)}
${recordingForm(ctx, t.folder)}
${section('Delete this topic', () => html`<p class="note">All its notes and calls leave the app. You are asked first.</p><form method="post" action="/notes/do/topic-delete">${topicField(ctx, t)}<button class="btn btn-quiet btn-danger" type="submit">Delete the topic</button></form>`)}`,
  };
}

export function renderEntry(ctx) {
  const { topic, entry } = ctx.params;
  const t = readTopic(ctx.dataDir, topic);
  const text = t ? readEntry(ctx.dataDir, topic, entry) : null;
  if (!t || text === null) return notFound();
  const e = t.timeline.find((x) => x.id === entry);
  return {
    title: `${e?.title ?? entry} · ${t.name}`,
    body: html`${pageHeader({ title: e?.title ?? entry, sub: day(e?.date ?? ''), back: [`/notes/${topic}`, t.name] })}<article class="section md">${renderMarkdown(text.replace(/^#\s.*\n/, ''), { headingOffset: 0 })}</article>
<form method="post" action="/notes/do/entry-delete">${topicField(ctx, t)}<input type="hidden" name="entry" value="${entry}"><button class="btn btn-quiet btn-danger" type="submit">Delete this ${e?.kind === 'Call' ? 'call' : 'note'}</button></form>`,
  };
}

export function renderHandover(ctx) {
  const t = readTopic(ctx.dataDir, ctx.params.topic);
  if (!t) return notFound();
  const text = buildHandover(t, (id) => readEntry(ctx.dataDir, t.folder, id), ctx.today);
  const moved = t.group === 'Moved to own project';
  const steps = ['Read the handover below.', 'Copy it.', here('Open a new Claude session in the new project folder and paste it as the first message.'), 'Press Mark as handed over. The topic moves to "Moved to own project" and stays readable.'];
  return {
    title: `Hand over · ${t.name}`,
    body: html`${pageHeader({ title: 'Hand over to a new project', sub: t.name, back: [`/notes/${t.folder}`, t.name] })}
<div class="notice notice-info"><p>This gathers every discussion of the topic into one text. Nothing is sent anywhere: it leaves ${sayHere('this computer')} only when you copy it.</p></div>
${section(moved ? 'Handed over' : 'Steps', () => html`${moved ? html`<p>This topic is in "Moved to own project". You can still copy the text below.</p>` : html`<ol>${steps.map((s) => html`<li>${s}</li>`)}</ol>`}<form method="post" action="/notes/do/topic-moved">${topicField(ctx, t)}<input type="hidden" name="to" value="${moved ? 'back' : 'moved'}"><button type="submit" class="btn btn-secondary">${moved ? 'Move back to my topics' : 'Mark as handed over'}</button></form>`)}
${section('Handover', () => copyBlock('handover', 'Handover text', text))}
${section('Preview', () => html`<div class="md">${renderMarkdown(text, { headingOffset: 1 })}</div>`)}`,
  };
}


// The page for a /notes/... path and its params, or null.
export function noteRoute(path) {
  let m = NOTE_HANDOVER.exec(path);
  if (m) return { render: renderHandover, params: { topic: m[1] } };
  m = NOTE_ENTRY.exec(path);
  if (m) return { render: renderEntry, params: { topic: m[1], entry: m[2] } };
  m = NOTE_TOPIC.exec(path);
  return m ? { render: renderTopic, params: { topic: m[1] } } : null;
}
