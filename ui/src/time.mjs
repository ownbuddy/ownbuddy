// Times as the person reads them: the app saves UTC (world time), pages show the time of this computer.

const two = (n) => String(n).padStart(2, '0');

// "2026-12-13T17:21:58Z" -> "2026-12-13 18:21" in Berlin. Only a full ISO time with a zone is moved; other text is kept as it is.
export function localTime(iso, { seconds = false } = {}) {
  if (typeof iso !== 'string' || !iso) return '';
  const d = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/.test(iso) ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return iso.replace('T', ' ').slice(0, seconds ? 19 : 16);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}${seconds ? `:${two(d.getSeconds())}` : ''}`;
}

const unit = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// 165000 -> "2 minutes 45 seconds". Never negative.
export function durationText(ms) {
  const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (s < 60) return unit(s, 'second');
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${unit(m, 'minute')} ${unit(s % 60, 'second')}` : unit(m, 'minute');
  return `${unit(Math.floor(m / 60), 'hour')}${m % 60 ? ` ${unit(m % 60, 'minute')}` : ''}`;
}
