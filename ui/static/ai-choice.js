// Settings, the AI card: the selects start from the choice picked above, so "Choose for each part" begins there.
document.addEventListener('change', (e) => {
  if (e.target.name !== 'ai' || e.target.form?.id !== 'ai-form' || e.target.value === 'parts') return;
  for (const s of e.target.form.querySelectorAll('.parts select')) s.value = e.target.value;
});
