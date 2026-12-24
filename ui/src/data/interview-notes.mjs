// An interview date typed on a job page is one note in the Notes cell of its tracker row, the same place interviews are
// read from today: "interview booked 2026-12-29 14:00 (round: Second round)". There is no second store.
const BOOKED = /^interview booked (\d{4}-\d{2}-\d{2})(?: (\d{1,2}:\d{2}))?(?: \(round: ([^)]*)\))?$/;

export const cleanRound = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f;|()]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
const when = ({ date, time, round }) => `${date}${time ? ` ${time}` : ''}${round ? ` (round: ${round})` : ''}`;
export const noteOf = (i) => `interview booked ${when(i)}`;
// What replaces a note that is taken off. It has none of the words the readers look for (booked, interview, call).
export const removedNote = (i) => `date taken off: ${i.date}${i.time ? ` ${i.time}` : ''}`;

export function bookedOf(notes) {
  return String(notes ?? '').split(';').map((s) => s.trim()).map((note) => {
    const m = BOOKED.exec(note);
    return m ? { note, date: m[1], time: m[2] ?? '', round: m[3] ?? '' } : null;
  }).filter(Boolean).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}
