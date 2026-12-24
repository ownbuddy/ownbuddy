# Learning

Study notes and question memory, run by the `learn` skill (in the ownbuddy root).
Ask any question you are studying; Claude checks here first, so a question you
asked before is answered with how it was explained last time, how you answered,
and how to improve.

## Files

- `index.md`: every topic and every question, one line each (the lookup table)
- `topics/{topic}.md`: study plan for a topic
- `questions/{topic}.md`: all questions for that topic, as entries below

## Question entry format

```markdown
### Q: What is a subagent in Claude Code?
- First asked: 2026-12-09 · Times asked: 1 · Last asked: 2026-12-09
- Next review: 2026-12-12
- Tags: claude-code, agents

**Short answer**
One or two short sentences to recall. Every question has one.

**Simple explanation**
One-sentence answer, then the plain explanation with an analogy.

**Example**
A small concrete example.

**Say it like this in an interview**
Two or three sentences.

**Your answers**
- 2026-12-10 (score 3/5): "the founder's own words, verbatim"
  - Improve: what was missing, and the better version.

**Better explanations added later**
- 2026-12-12: a clearer way to say it.
```

## Topic file format

```markdown
# Topic: LangGraph
Why it matters: ...
Levels: basics → working knowledge → interview ready
## Plan
- Day 1: ...
## Resources (checked links)
## Check yourself
- Level 1 questions ...
## Progress
- [ ] Level 1 quiz passed
```

## Review schedule

After each scored answer: score 1 to 2 → review tomorrow, 3 → in 3 days,
4 → in 7 days, 5 → in 21 days. Each review also appears in `{DATA}/reminders.md`.

## Study notes tab (ownbuddy web app)

The Study notes tab reads and writes the same files.

- Under each question the tab shows the `**Short answer**` part. An older entry
  without one shows the first two sentences of its explanation.
- A question entry may also have `- Interval: N` (the last gap in days) and
  `- Source: ...`. The tab keeps every other line of an entry as it is.
- Review cards: Again → tomorrow, Hard → the last gap again, at most 3 days, Good → twice the last gap,
  Easy → three times the last gap, never more than 180 days. The tab sets
  `Next review` and `Interval` and updates the `Next review` cell of the
  question's row in `index.md` when there is one.
- Each rating is logged in `reviews.csv` (date, topic, id, rating). The streak
  and the history of a question come from it.
- Notes saved from Claude go under `## Notes` in `topics/{topic}.md`, one
  `### title` each.
