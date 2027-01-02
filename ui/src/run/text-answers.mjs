// What Ownbuddy does with the answer of an AI that only does text, when it is not quite in the shape asked for.

// The { … } blocks of a text that are one JSON object each. Braces inside quoted text do not count. A block that never
// closes means a cut answer, so then none is returned.
function blocks(text) {
  const found = [];
  let depth = 0; let start = 0; let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) { if (c === '\\') i += 1; else if (c === '"' || c === '\n') quoted = false; continue; }
    if (c === '{') { if (depth === 0) start = i; depth += 1; } else if (depth && c === '"') quoted = true;
    else if (depth && c === '}') {
      depth -= 1;
      if (depth) continue;
      try { found.push({ data: JSON.parse(text.slice(start, i + 1)), start, end: i + 1 }); } catch { /* braces in prose */ }
    }
  }
  return depth ? [] : found;
}

// Is the block the end of the answer, on lines of its own? One inside a sentence, a quote or a list is only an example.
const bare = (s) => /^(?:```\w{0,20})?$/.test(s.trim()); // nothing, or the marks of a code block
const standsAlone = (text, b) => bare(text.slice(0, b.start).split('\n').pop()) && bare(text.slice(b.end));

// An answer that left out only the marker line before its data block gets the line, when there is exactly one such block
// and nothing comes after it. name: the kind's marker word (its "data" mark), as in <<name:json>>.
export function withMarker(text, name) {
  if (!name || text.length > 200000 || text.includes(`<<${name}:`)) return text;
  const found = blocks(text);
  return found.length === 1 && standsAlone(text, found[0]) ? `${text}\n<<${name}:json>> ${JSON.stringify(found[0].data)}` : text;
}

// Typing mistakes small models make on the marker line: <<name:json>{…}` with one > too few, or a stray ` or > after the
// object, or the next marker on the same line. Only the marks around the object change, never the object itself.
const MARKER = /^([ \t]*<<\w{2,20}:json>)>?([ \t]*)(?=\{)/gm;
export function tidyMarkers(text) {
  if (text.length > 200000) return text;
  return text.split('\n').map((line) => {
    const fixed = line.replace(MARKER, '$1>$2');
    if (!/^[ \t]*<<\w{2,20}:json>>[ \t]*\{/.test(fixed)) return line;
    const b = blocks(fixed)[0];
    const rest = b && /^[`>]{0,3}[ \t]*(<<\w{2,20}:start>>)?$/.exec(fixed.slice(b.end).trim()); // trimmed first: thousands of spaces stay quick
    return rest ? `${fixed.slice(0, b.end)}${rest[1] ? `\n${rest[1]}` : ''}` : line;
  }).join('\n');
}
