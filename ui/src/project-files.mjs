// Read only readers for the project files the Project page shows.
import { join } from 'node:path';
import { readData, listFiles } from './files.mjs';

export const MAX_TEAM_LOGS = 10;
export const PROJECT_FILES = { status: 'status.md', inbox: 'founder-inbox.md', decisions: 'decisions.md' };

// One project file: text, null when missing. Throws FileTooBigError when over 5 MB,
// so the page can show the too-big note inside that part only (section() catches it).
export function readProjectFile(projectDir, key) {
  const name = PROJECT_FILES[key];
  if (!name) throw new Error('unknown project file');
  return readData(join(projectDir, name));
}

// Never throws: a too-big file gives a lazy getter-free result of null here and is
// reported by name in `tooBig`, so one big file cannot hide the other parts.
export function readProjectFiles(projectDir) {
  const out = { status: null, inbox: null, decisions: null, tooBig: [] };
  for (const key of Object.keys(PROJECT_FILES)) {
    try { out[key] = readProjectFile(projectDir, key); } catch (e) {
      if (e && e.code === 'OWNBUDDY_TOO_BIG') out.tooBig.push(key); else throw e;
    }
  }
  return out;
}

// Newest first by file name (names start with YYYY-MM-DD). Only .md files, at most MAX_TEAM_LOGS.
// A too-big log is skipped and its name goes to `skipped` (second result via readTeamLogsDetailed).
export function readTeamLogsDetailed(projectDir) {
  const dir = join(projectDir, 'team-log');
  const logs = [];
  const skipped = [];
  const names = listFiles(dir, '.md')
    .filter((n) => /^\d{4}-\d{2}-\d{2}/.test(n))
    .sort().reverse()
    .slice(0, MAX_TEAM_LOGS);
  for (const name of names) {
    try {
      const text = readData(join(dir, name));
      if (text !== null) logs.push({ name, text });
    } catch (e) {
      if (e && e.code === 'OWNBUDDY_TOO_BIG') skipped.push(name); else throw e;
    }
  }
  return { logs, skipped };
}

export function readTeamLogs(projectDir) {
  return readTeamLogsDetailed(projectDir).logs;
}
