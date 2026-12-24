// Run kind "form-fill": Claude reads what the person said or typed in the Ask box above an Add form and answers with the
// form's fields (data/fill-forms.mjs). Claude gets no tool at all (scope noTools). Nothing is saved: the page shows the
// form filled in and marked, and the person presses the form's own Save. params: { form, topic?, text }.
import { textOf } from './shared.mjs';
import { checkFill, fillPrompt, parseFill } from '../../data/fill-forms.mjs';

export const runKind = {
  name: 'form-fill',
  lane: 'claude',
  timeoutMs: 180000,
  build(params, env) {
    const p = checkFill(params);
    const text = String(params?.text ?? '').trim();
    if (!p) return { error: 'This form is not known.' };
    if (!text) return { error: 'Please say or type what to fill in.' };
    return { program: 'claude', scope: 'noTools', tempCwd: true, prompt: fillPrompt(p.form, text, env?.today ?? ''), label: `Fill a form: ${text.slice(0, 80)}` };
  },
  finalize(output, meta = {}) {
    const p = checkFill(meta.params);
    if (!p) return { error: 'This form is not known.' };
    const r = parseFill(p.form, textOf(output));
    if (r.error) return { error: r.error };
    return { artifacts: { 'fill.json': JSON.stringify(r.values) }, message: 'The form is filled in. Check it, then save.' };
  },
};
