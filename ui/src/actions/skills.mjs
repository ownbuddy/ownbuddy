// Tell Claude about your skills: the answers of /career/skills go to the profile notes, one fact a step through the
// memory-add write (the same write and the same wording as Raise a score). Direct: the person typed each answer on the
// page itself and only true answers are written ("No" with no words is not saved).
import { one, HttpError } from '../http.mjs';
import { cleanText } from '../run/kinds/common.mjs';
import { LEVELS, gapFact } from '../data/paste-gaps.mjs';
import { runWriteSequence } from '../run/exec.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';
import { stage } from './stage.mjs';

const MAX = 12;
export const actions = {
  'skills-answer': {
    direct: true,
    validate(fields) {
      const facts = [];
      for (const key of fields.getAll('q').slice(0, MAX)) {
        if (!/^s\d{1,2}$/.test(key)) continue;
        const level = one(fields, `level:${key}`);
        if (!Object.hasOwn(LEVELS, level)) continue;
        const fact = gapFact({ requirement: cleanText(one(fields, `skill:${key}`), 200) }, { level, note: cleanText(one(fields, `note:${key}`), 200) });
        if (fact) facts.push(fact);
      }
      return facts.length ? { args: { facts } } : { error: 'Choose an answer for at least one skill. "No" needs a few words to be saved.' };
    },
    async runDirect({ facts }, ctx) {
      const steps = facts.map((fact) => ({ kind: 'memoryAdd', params: { input: stage(ctx, 'memory-add.json', JSON.stringify({ fact })) } }));
      const seq = await (ctx.writeSequence ?? runWriteSequence)(steps, { jobSearchDir: jobSearchDirOf(ctx.rootDir), dataDir: ctx.dataDir });
      if (!seq.ok) throw new HttpError(409, seq.busy ? 'Another change is running. Try again in a moment.' : cleanText(seq.failed?.message || 'Your profile could not be written.', 300));
      return { redirect: `/career/skills?saved=${facts.length}` };
    },
  },
};
