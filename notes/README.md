# Notes

Share any topic, idea or call recording. The `notes` skill saves it under the
right topic and adds to the same topic next time.

Everything under `data/` is personal and git-ignored.

## Files

- `data/notes/index.md`: one row per topic
- `data/notes/{topic}/notes.md`: the topic
- `data/notes/{topic}/{YYYY-MM-DD}-{name}.md`: summary of one call
- `data/notes/{topic}/recordings/`: the audio and its transcripts

## Index format

| Topic | What it is | Folder | Last note | Group | Status |
|---|---|---|---|---|---|
| Example shop | Helping with an online shop | example-shop | 2026-12-17 | Early projects | Discussing |

Group: `Early projects` (default) or `Personal`. Status: `Idea`, `Discussing`, `Ongoing` or
`Handed over` (shown under "Moved to own project"). The Notes tab in the web UI shows all of it.
No HTML files: the Notes tab shows the Markdown.

## Topic format

Headings, in this order: `Where it stands` (two or three lines), `People`,
`Open points`, `Done points`, `Decisions` (dated), `Notes` (one heading per note starting with its date,
`### YYYY-MM-DD: title`, newest first).

Open points are `- ` bullets, one per point, with the date it was noted at the end: `- Send the list (2026-12-12)`.
A point that is done moves, as it was written, to `Done points` with `(done YYYY-MM-DD)` added at the end, newest
first. Undo takes the tag off and moves it back to the end of `Open points`.

## Call format

Always in English. Headings, in this order:

1. `Summary`
2. `My action points` (each with its deadline)
3. `I need to follow up with others` (who, what, by when)
4. `Others will follow up with me` (who, what, by when)
5. `Deadlines`
6. `Decisions`
7. `Owner not clear` and `Unclear parts` (with the time in the recording)

Leave out a heading that has nothing under it, except `My action points`.

## In the app

The Notes tab does all of it without the terminal: start a topic, add a note, upload a recording
(mp3, m4a, wav, webm, mp4, mov, up to 1 GB) or record one with the browser's microphone. A recording is
turned into text on this Mac (`scripts/notes-recording.sh`, then `transcribe.sh`), then Claude, with no
tools and no files, writes the summary, and the app saves the call file, the topic and the reminders.

On a topic page you can also tick an open point done (with Undo, and a page of done points), ask Claude a
question about the topic, and let Claude summarise it. Claude gets no tools: only that topic's notes and call files
are in its prompt. Nothing changes until you press a button on the answer or the summary: add an open point, save
the answer as a note, or Save the summary (a dated "Summary by Claude" note, the new open points you tick, and
Where it stands if you tick that). Cancel saves nothing.

## Transcribing

`scripts/transcribe.sh <audio-file> <output-dir> <language>` runs Whisper on this
Mac (Apple Silicon). It needs `python3` 3.9 or newer; `ffmpeg` is not needed. The first run downloads about 3 GB.
