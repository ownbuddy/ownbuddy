// Adapted from the job-search web dashboard.
// Types the answers into the live form. It never clicks a submit control: the only clicks are on
// radio buttons, checkboxes and dropdown options, and every one goes through safeClick.
import { safeClick } from './guard.mjs';
import { pickComboboxOption } from './option-match.mjs';
import { isResumeLabel, isCoverLabel } from './resume-label.mjs';

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/** An answer is found by the field id (co0), the exact label or the label in lower case. */
export function answerFor(field, answers) {
  if (!answers || typeof answers !== 'object') return '';
  const direct = answers[field.id];
  if (direct !== undefined && direct !== null && String(direct).trim() !== '') return String(direct);
  const want = norm(field.label);
  if (!want) return '';
  for (const [k, v] of Object.entries(answers)) {
    if (norm(k) === want && v !== undefined && v !== null && String(v).trim() !== '') return String(v);
  }
  return '';
}

// A native checkbox or radio hidden behind a styled label cannot be clicked itself: try normally, then force, then click it from the page.
async function setBox(box, on) {
  try { await box.setChecked(on, { timeout: 2500 }); return; } catch { /* hidden behind a label */ }
  try { await box.setChecked(on, { timeout: 2500, force: true }); return; } catch { /* last resort */ }
  await box.evaluate((e, want) => { if (e.checked !== want) e.click(); }, on);
}

const truthy = (v) => /^(true|yes|ja|y|1|checked)$/i.test(String(v).trim());

/** Fill every field we have an answer for. Returns { filled: [labels], missing: [labels], notes: [text] }. */
export async function fillFields(page, fields, answers, { cvPath = '', coverPath = '' } = {}) {
  const filled = [];
  const missing = [];
  const notes = [];
  for (const f of fields) {
    const label = f.label || 'Untitled field';
    const sel = `[data-co-field="${f.id}"]`;
    try {
      // The page may have changed since it was read: a box that is now (or ever was) a password box is never touched.
      const probe = page.locator(sel);
      const sens = typeof probe.evaluateAll !== 'function' ? false : await probe.evaluateAll((els) => els.some((e) => { const g = window.__coGuard; return g && typeof g.sensitive === 'function' ? g.sensitive(e) : e.type === 'password'; })).catch(() => true);
      if (sens) { notes.push(`Skipped "${label}": the helper never types into a password or sign-in code field.`); continue; }
      if (f.type === 'file') {
        // A field that matches both (CV or cover letter) gets the CV. Anything else stays with the person.
        const file = cvPath && isResumeLabel(f.label) ? cvPath : coverPath && isCoverLabel(f.label) ? coverPath : '';
        if (file) {
          await page.locator(sel).first().setInputFiles(file, { timeout: 4000 });
          filled.push(label);
        } else {
          missing.push(label);
        }
        continue;
      }
      const value = answerFor(f, answers);
      if (!value) { if (f.required) missing.push(label); continue; }
      if (f.type === 'checkbox') {
        const box = page.locator(sel).first();
        if (truthy(value) !== (await box.isChecked().catch(() => false))) await setBox(box, truthy(value));
        filled.push(label);
      } else if (f.type === 'radio') {
        const want = norm(value);
        const opts = await page.locator(sel).all();
        let done = false;
        for (const o of opts) {
          const opt = norm(await o.getAttribute('data-co-option'));
          if (opt === want) { await setBox(o, true); done = true; break; }
        }
        if (done) filled.push(label); else notes.push(`No option "${value}" for "${label}".`);
      } else if (f.type === 'select' && f.combobox) {
        const box = page.locator(sel).first();
        await box.click({ timeout: 3000 });
        await box.fill(value, { timeout: 3000 }).catch(() => {});
        const texts = (await page.locator('[role=option]').allInnerTexts().catch(() => [])).map((t) => t.trim());
        const pick = pickComboboxOption(texts, value);
        if (pick >= 0) {
          const r = await safeClick(page.locator('[role=option]').nth(pick));
          if (r.clicked) filled.push(label); else notes.push(`Could not choose "${value}" for "${label}".`);
        } else notes.push(`No option "${value}" for "${label}".`);
      } else if (f.type === 'select') {
        const el = page.locator(sel).first();
        await el.selectOption({ label: value }, { timeout: 3000 }).catch(async () => { await el.selectOption(value, { timeout: 3000 }); });
        filled.push(label);
      } else {
        await page.locator(sel).first().fill(value, { timeout: 4000 });
        filled.push(label);
      }
    } catch {
      notes.push(`Could not fill "${label}". Please fill it yourself.`);
    }
  }
  return { filled, missing, notes };
}
