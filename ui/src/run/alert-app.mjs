// The small "Ownbuddy" Mac app that shows the alerts, made once with osacompile in {DATA}/ui-state/alerts. With a waiting
// text file it shows that notification and removes the file; started without one (what a click on an alert does) it opens
// the Tasks page: in the Mac app when app.txt names one, else in the browser. So a click never opens Script Editor. If the app cannot be made, no alert is sent.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, renameSync } from 'node:fs';
import { join } from 'node:path';

// Fixed source: the alert text, the port and the Mac app's path are read from files, never written into it.
export const SOURCE = `on run
  my act()
end run
on reopen
  my act()
end reopen
on act()
  set here to do shell script "/usr/bin/dirname " & quoted form of POSIX path of (path to me)
  set waitingFile to here & "/waiting.txt"
  try
    set said to paragraphs of (read (POSIX file waitingFile) as «class utf8»)
  on error
    set p to (read (POSIX file (here & "/port.txt"))) as integer
    try
      set macApp to (read (POSIX file (here & "/app.txt")) as «class utf8»)
      do shell script "/usr/bin/open -a " & quoted form of macApp & " http://127.0.0.1:" & p & "/tasks"
    on error
      open location "http://localhost:" & p & "/tasks"
    end try
    return
  end try
  do shell script "/bin/rm -f " & quoted form of waitingFile
  display notification (item 2 of said) with title (item 1 of said)
  delay 2
end act`;

const run = (file, args) => new Promise((ok, fail) => { execFile(file, args, { timeout: 30000, env: {} }, (err) => (err ? fail(err) : ok())); });
const oneLine = (s) => String(s).replace(/[\r\n\u2028\u2029]+/g, ' ').slice(0, 200);

// createAlertApp({ dataDir, exec? }).send({ title, text, port, macApp? }) -> true when the app was opened. Never rejects.
export function createAlertApp({ dataDir, exec = run }) {
  const dir = join(dataDir, 'ui-state', 'alerts');
  const app = join(dir, 'Ownbuddy.app');
  const waiting = join(dir, 'waiting.txt');
  // One bundle id per data folder, so a click opens the copy that sent the alert.
  const id = `io.ownbuddy.alerts.${createHash('sha256').update(dir).digest('hex').slice(0, 8)}`;
  const stamp = createHash('sha256').update(SOURCE + id).digest('hex');
  const made = () => existsSync(app) && existsSync(join(dir, 'built')) && readFileSync(join(dir, 'built'), 'utf8') === stamp;

  async function build() {
    const draft = join(dir, 'draft.app');
    const plist = join(draft, 'Contents', 'Info.plist');
    rmSync(draft, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    try {
      await exec('/usr/bin/osacompile', ['-o', draft, ...SOURCE.split('\n').flatMap((line) => ['-e', line])]);
      for (const [key, type, value] of [['CFBundleIdentifier', '-string', id], ['CFBundleName', '-string', 'Ownbuddy'], ['LSUIElement', '-bool', 'YES']]) {
        await exec('/usr/bin/plutil', ['-replace', key, type, value, plist]); // LSUIElement: no Dock icon
      }
      await exec('/usr/bin/codesign', ['--force', '--sign', '-', draft]); // the Info.plist changed
      rmSync(app, { recursive: true, force: true });
      renameSync(draft, app);
      writeFileSync(join(dir, 'built'), stamp);
    } finally { rmSync(draft, { recursive: true, force: true }); }
  }

  async function send({ title, text, port, macApp }) {
    try {
      if (!made()) await build();
      writeFileSync(join(dir, 'port.txt'), String(Number(port)));
      const appFile = join(dir, 'app.txt');
      if (macApp) writeFileSync(appFile, macApp); else rmSync(appFile, { force: true });
      writeFileSync(waiting, `${oneLine(title)}\n${oneLine(text)}\n`, { mode: 0o600 });
      await exec('/usr/bin/open', ['-g', '-n', app]); // -n: a new start, so it reads the file
      // If the app never read it, a later click must still open the page.
      setTimeout(() => { try { rmSync(waiting, { force: true }); } catch { /* nothing to do */ } }, 20000).unref();
      return true;
    } catch {
      try { rmSync(waiting, { force: true }); } catch { /* same */ }
      return false;
    }
  }
  return { send };
}
