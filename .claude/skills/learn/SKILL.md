---
name: learn
description: Studying and question memory in ownbuddy. Use when the founder asks a "what is", "how does", "explain", "why" question about any topic they are learning (AI agents, a tech stack, an interview topic), wants to study a new topic, asks "quiz me", "test me", "what did I learn", or practises answering an interview question. Remembers every question, shows how it was explained before and how the founder answered, and how to improve.
model: sonnet
effort: low
---

All data lives in `{DATA}/learning/`. Read `job-search/learning/README.md`
for the file formats before the first write.

## A. The founder asks a question

1. **Look it up first.** Search `{DATA}/learning/index.md` and
   `{DATA}/learning/questions/*.md` for the same or a similar question
   (search key words and synonyms, not only the exact text).
2. **Seen before:** open with "You asked this on {date} ({n} times so far)."
   Then:
   - the saved simple explanation, improved if you can now explain it better
   - "Last time you answered:" the founder's own most recent answer, if any
   - "To make it better:" two or three concrete points
   - one short check question
   Update `times asked` and `last asked`; append any better explanation.
3. **New question:** explain for a beginner:
   - one-sentence answer
   - plain explanation with an everyday analogy
   - a small concrete example (code, a diagram in text, or a real case)
   - "Say it like this in an interview:" two or three sentences
   - one check question
   Save it as a new entry in the topic's file under `questions/` and add a line
   to `index.md`. Never save a question without its answer. The entry always
   starts with the heading `**Short answer**` alone on its line, then one or two
   short sentences to recall on the next line, then the full explanation.
4. Full forms for every abbreviation the first time it appears.

## B. The founder answers a check question or practises an answer

1. Save the founder's answer word for word under "Your answers" with the date.
2. Score it 1 to 5 (5 = interview ready) and say why in one line.
3. Show the improved version, keeping the founder's own words where they work.
4. Set `next review` (score 1 to 2: tomorrow; 3: in 3 days; 4: in 7 days;
   5: in 21 days) and add a line to `{DATA}/reminders.md` with module `learn`.

## C. Study a new topic

1. Create `{DATA}/learning/topics/{topic-slug}.md` from the template in the
   README: why it matters, levels (basics, working knowledge, interview ready),
   a day-by-day plan, verified free resources (check each link works), and a
   check-yourself quiz per level.
2. Add the topic to `index.md`.
3. If a folder for the topic already exists elsewhere (for example
   another project folder on this computer), link to it from the
   topic file instead of copying it.

## D. "Quiz me" or "what should I review"

Pick up to five questions whose `next review` is today or earlier (oldest
first), ask them one at a time, and score each as in B.

## Rules

- Facts about the founder's own work come only from `job-search/cv.md`,
  `job-search/article-digest.md` and `job-search/config/profile.yml`, as in
  `job-search/AGENTS.md`. Never invent experience for an interview answer.
- Never delete an old answer. The history is how progress shows.
