// Mac alerts: a macOS notification when a task needs the person or did not finish. On by default; the "alerts" key of
// {DATA}/ui-state/settings.json turns it off (Settings, "Mac alerts"). Only on macOS, never under node --test or with
// OWNBUDDY_ALERTS=0 (copies used for testing). Alerts of one minute go out as one, never while an Ownbuddy page is visible,
// and never twice for one run ({DATA}/ui-state/alerts-sent.json). run/alert-app.mjs shows them.
import { join } from 'node:path';
import { places, readConfig, realish, ROOT, status } from '../../../scripts/mac-app/place.mjs';
import { createAlertApp } from '../run/alert-app.mjs';
import { held } from '../run/hold-state.mjs';
import { readSettings, writeSettings } from '../run/claude.mjs';
import { createState } from '../state.mjs';
import { parsePort } from '../config.mjs';
import { stateOf, tabOf } from './tasks.mjs';
import { KIND as MORNING } from '../today/today.mjs';

const TITLE = 'Ownbuddy';
const WINDOW = 60000; // alerts of one minute become one
const SEEN_FOR = 15000; // static/tasks-live.js asks for the count every 5 seconds, only while the page is visible
const SENT = 'alerts-sent.json';
const PHONE_CONNECTED = 'A phone was connected to your Ownbuddy. If this was not you, remove it in Settings.';
// The alert names only the part of ownbuddy a task belongs to, never its label: a label can hold a person, an employer
// or a letter subject, and alerts show on a locked screen and stay in Notification Centre.
const PART = { career: 'Job hunt', reminders: 'Reminders', notes: 'Notes', letters: 'Letters' };
// Runs that do not alert: the person is reading the answer already (assistant, claude-check) or it runs by itself every day.
const QUIET = new Set([MORNING, 'assistant', 'claude-check', 'codex-check', 'copilot-check', 'ollama-look', 'ollama-check', 'speak-transcribe', 'form-fill', 'backup', 'restore']); // a backup: the page and, for weekly, one Home line; a restore has its page

export function readAlerts(dataDir) {
  try { return readSettings(join(dataDir, 'ui-state')).alerts?.on !== false; } catch { return true; }
}
export function setAlerts(dataDir, on) {
  writeSettings(join(dataDir, 'ui-state'), { alerts: { on: on === true } });
}

// The body of the alert for one settled run, or null when there is nothing to say.
// Only needs-you and failed alert. Apply for me steps and the steps of a pasted list (they have their own page), the QUIET
// kinds and a task the person stopped do not.
export function alertText(run, decisions = {}) {
  if (!run || QUIET.has(run.kind) || run.params?.oneClick || run.params?.bulk) return null;
  const part = `a ${PART[tabOf(run)] ?? 'Ownbuddy'} task`;
  const state = stateOf(run, decisions);
  if (state === 'needs-you' && !run.chained) return `${part[0].toUpperCase()}${part.slice(1)} needs you. Open Tasks to answer.`;
  if (state === 'failed') return `This task did not finish: ${part}. Open Tasks to see why.`;
  return null;
}

export const mayAlert = (platform = process.platform, env = process.env) =>
  platform === 'darwin' && !env.NODE_TEST_CONTEXT && env.OWNBUDDY_ALERTS !== '0';

// The path of the Mac app when it is there and opens this folder, else null: a click then opens the browser.
export function macAppFor({ env = process.env, folder = ROOT } = {}) {
  if (process.env.NODE_TEST_CONTEXT && !env.OWNBUDDY_MAC_APP_DIR) return null; // a test never looks at the real Applications
  try {
    const found = status({ env, folder });
    const config = readConfig(places(env).config);
    return ['ready', 'newer'].includes(found.state) && config && realish(config.folder) === realish(folder) ? found.app : null;
  } catch { return null; }
}

// createAlerts({ dataDir, decisions?, send?, wait?, now?, port?, macApp? }). send({ title, text, port, macApp }) shows one;
// tests pass their own.
export function createAlerts({ dataDir, decisions = () => ({}), send, wait = WINDOW, now = Date.now, port = parsePort(process.env.PORT), macApp = macAppFor } = {}) {
  const on = !!send || mayAlert();
  const show = send ?? createAlertApp({ dataDir }).send;
  const pending = new Map(); // key -> () => text or null, asked again when it goes out
  let seenAt = -Infinity;
  let timer = null;

  const sent = () => { try { const v = JSON.parse(createState(join(dataDir, 'ui-state')).readText(SENT) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  function flush() {
    timer = null;
    const texts = [...pending.values()].map((text) => text()).filter(Boolean);
    pending.clear();
    if (!texts.length || now() - seenAt < SEEN_FOR || !readAlerts(dataDir) || held(dataDir)) return;
    show({ title: TITLE, text: texts.length === 1 ? texts[0] : `${texts.length} tasks need your attention. Open Tasks to see them.`, port, macApp: macApp() });
  }
  function add(key, text) {
    if (!on || !text() || !readAlerts(dataDir) || held(dataDir)) return;
    const before = sent();
    if (before.includes(key)) return;
    try { createState(join(dataDir, 'ui-state')).writeAtomic(SENT, `${JSON.stringify([...before, key].slice(-500))}\n`); } catch { return; } // better silent than twice
    pending.set(key, text);
    if (!timer) { timer = setTimeout(() => { try { flush(); } catch { /* an alert is a courtesy */ } }, wait); timer.unref(); }
  }
  return {
    onSettled: (r) => add(r?.id, () => alertText(r, decisions())),
    notify: (key, text) => add(key, () => text), // a fixed text (a pasted job list is read)
    pageSeen: () => { seenAt = now(); },
    // At once, and also while a page is open: whoever owns this Mac must hear of it. Home shows it too.
    phoneConnected: () => { if (on && readAlerts(dataDir)) show({ title: TITLE, text: PHONE_CONNECTED, port, macApp: macApp() }); },
  };
}
