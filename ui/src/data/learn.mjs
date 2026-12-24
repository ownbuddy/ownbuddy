// Reads {DATA}/learning/index.md: every table as found, plus the topic and question file names.
import { join } from 'node:path';
import { readData, listFiles } from '../files.mjs';
import { tables, clean } from '../md.mjs';
import { findDate } from '../dates.mjs';

// A review column is a header that is exactly one of these (trimmed, lower case).
const REVIEW_HEADERS = ['next review', 'review date', 'review due', 'review on', 'due', 'due date'];
const isReview = (h) => REVIEW_HEADERS.includes(clean(h).trim().toLowerCase());

// Parses the index text. today is YYYY-MM-DD. Returns { tables: [{ heading, headers, rows, reviewCol, dueCount }] }.
// Rows keep their cells as found (marks stripped). When a review column exists, rows are sorted by its date
// (rows without a readable date last, order kept) and each row gets due: true when the date is today or earlier.
export function parseLearning(text, today) {
  const out = tables(text ?? '').map((t) => {
    const reviewCol = t.headers.find(isReview) ?? null;
    let rows = t.rows.map((r) => ({
      cells: t.headers.map((h) => clean(r[h] ?? '')),
      date: reviewCol ? findDate(r[reviewCol]) : null,
    }));
    rows = rows.map((r) => ({ ...r, due: !!(reviewCol && r.date && today && r.date <= today) }));
    if (reviewCol) {
      rows = rows
        .map((r, i) => ({ r, i }))
        .sort((a, b) => (a.r.date && b.r.date ? (a.r.date < b.r.date ? -1 : a.r.date > b.r.date ? 1 : a.i - b.i)
          : a.r.date ? -1 : b.r.date ? 1 : a.i - b.i))
        .map((x) => x.r);
    }
    return {
      heading: clean(t.heading),
      headers: t.headers.map(clean),
      rows, reviewCol: reviewCol ? clean(reviewCol) : null,
      reviewIndex: reviewCol ? t.headers.indexOf(reviewCol) : -1,
      dueCount: rows.filter((r) => r.due).length,
    };
  });
  return { tables: out };
}

// null when index.md is missing. Throws FileTooBigError when it is over 5 MB. topics and questions are file names (without folders).
export function readLearning(dataDir, today) {
  const dir = join(dataDir, 'learning');
  const text = readData(join(dir, 'index.md'));
  if (text === null) return null;
  return {
    ...parseLearning(text, today),
    topicFiles: listFiles(join(dir, 'topics'), '.md'),
    questionFiles: listFiles(join(dir, 'questions'), '.md'),
  };
}
