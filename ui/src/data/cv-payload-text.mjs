// The tailored CV (JSON, schema in modes/pdf.md) as Markdown a person can read on the run page.
// Only for reading: the PDF is still built from the JSON. Unknown or missing parts are skipped.

// One line of plain text: a value can never start a new Markdown block.
const line = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim() : '');
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const list = (v) => (Array.isArray(v) ? v : []);
const join = (values, mark = ' · ') => values.map(line).filter(Boolean).join(mark);
// The PDF links to the url, so an address that differs from the words shown is written out.
const bare = (v) => line(v).replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '').toLowerCase();
const link = (v) => {
  const { url, display } = obj(v);
  return line(url) && line(display) && bare(url) !== bare(display) ? `${line(display)} (${line(url)})` : line(display) || line(url);
};
const bullet = (v) => (line(v) ? `- ${line(v)}` : '');

export function cvPayloadText(payload) {
  const cv = obj(payload);
  const who = obj(cv.candidate);
  const titles = obj(cv.sections);
  const out = [];
  const part = (key, name, blocks) => {
    const filled = blocks.filter(Boolean);
    if (filled.length) out.push(`## ${line(titles[key]) || name}`, ...filled);
  };
  const items = (v) => list(v).map(obj);
  const lines = (rows) => [rows.filter(Boolean).join('\n')];
  const titled = (e) => bullet(join([e.title, e.org, e.location, e.year, e.description, e.url], ', '));

  if (line(who.name)) out.push(`# ${line(who.name)}`);
  out.push(line(who.title), join([who.location, who.email, who.phone, ...['linkedin', 'github', 'portfolio'].map((k) => link(who[k]))]));
  part('summary', 'Summary', [line(cv.summary)]);
  part('competencies', 'Core Competencies', [join(list(cv.competencies))]);
  part('experience', 'Experience', items(cv.experience).flatMap((e) => [
    join([e.role, e.company], ', ') && `### ${join([e.role, e.company], ', ')}`,
    join([e.dates, e.location]), line(e.context), ...lines(list(e.bullets).map(bullet)),
  ]));
  part('projects', 'Projects', items(cv.projects).flatMap((p) => [
    line(p.name) && `### ${line(p.name)}`,
    join([p.badge, p.tech, p.url]), line(p.description), ...lines(list(p.bullets).map(bullet)),
  ]));
  part('education', 'Education', lines(items(cv.education).map(titled)));
  part('certifications', 'Certifications', lines(items(cv.certifications).map(titled)));
  part('awards', 'Awards', lines(items(cv.awards).map(titled)));
  part('skills', 'Skills', lines(items(cv.skills).map((s) => {
    const names = Array.isArray(s.items) ? join(s.items, ', ') : line(s.items);
    return names && bullet(join([s.category, names], ': '));
  })));
  part('interests', 'Interests', [join(list(cv.interests), ', ')]);
  out.push(line(cv.consent));
  return out.filter(Boolean).join('\n\n');
}
