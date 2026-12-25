// The list of parts on Settings follows the choice above it, so the person sees what Save will keep.
document.addEventListener('change', (e) => {
  if (e.target.name !== 'ai' || e.target.form?.id !== 'ai-form') return;
  for (const s of e.target.form.querySelectorAll('.parts select')) s.value = e.target.value;
});
