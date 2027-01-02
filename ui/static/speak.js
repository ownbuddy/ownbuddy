// Speak to Claude. Shows the Speak row under each Ask box (pages/speak.mjs) and records the microphone with the same
// MediaRecorder steps as Notes "Record now". Stop sends the sound to this computer's server, which turns it into text
// with Whisper on this Mac (nothing goes to Apple or Google). The text lands in the box; with "Send when I stop" ticked the
// form is sent at once, otherwise the person reads and fixes it first. Without this script the boxes work by typing.
(() => {
  const can = !!(window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.fetch && window.FormData);
  const TYPES = ['audio/webm', 'audio/mp4', 'audio/ogg'];
  const pad = (n) => String(n).padStart(2, '0');
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

  document.querySelectorAll('[data-speak]').forEach((box) => {
    if (box.dataset.ready) return;
    box.dataset.ready = '1';
    const field = document.getElementById(box.dataset.speak);
    const form = field && field.form;
    if (!can || !form) return;
    const $ = (n) => box.querySelector(`[data-speak-part="${n}"]`);
    const act = (n) => box.querySelector(`[data-speak-act="${n}"]`);
    const start = act('start');
    const stop = act('stop');
    const cancel = act('cancel');
    const auto = act('auto');
    const rec = $('rec');
    const clock = $('clock');
    const status = $('status');
    const hint = $('hint');
    const label = $('label');
    const token = form.querySelector('input[name="csrf"]');
    const off = box.hasAttribute('data-speak-off'); // voice does not work here: only the file pickers are set up
    start.hidden = off;
    $('auto').hidden = off;
    for (const pick of box.querySelectorAll('.ask-file-input')) { // each picker becomes one button that names the chosen files
      const pickLabel = pick.id ? box.querySelector(`label[for="${pick.id}"]`) : null;
      if (!pickLabel) continue;
      const first = pickLabel.textContent;
      box.classList.add('has-picker');
      if (pickLabel.hasAttribute('data-needs-js')) { pickLabel.hidden = false; pick.hidden = false; }
      if (pick.dataset.copyTo) { // a camera button that fills the form's one file field (the upload takes one file)
        pick.addEventListener('change', () => {
          const to = document.getElementById(pick.dataset.copyTo);
          if (!to || !pick.files[0] || typeof DataTransfer !== 'function') return;
          const dt = new DataTransfer(); dt.items.add(pick.files[0]); to.files = dt.files; to.dispatchEvent(new Event('change'));
        });
      }
      pick.addEventListener('change', () => {
        const n = pick.files.length;
        pickLabel.textContent = n === 1 ? `${first}: ${pick.files[0].name}` : n ? `${first}: ${n} files` : first;
      });
    }

    let recorder = null;
    let timer = null;
    let dropped = false;
    const say = (text, kind) => { status.textContent = text; status.className = `speak-status safe${kind ? ` is-${kind}` : ''}`; };
    const idle = (again) => {
      rec.hidden = true; hint.hidden = true; start.hidden = false; start.disabled = false; auto.disabled = false; box.classList.remove('is-busy');
      label.textContent = again || 'Speak';
      clearInterval(timer);
      box.classList.remove('is-recording');
    };
    const warnLeave = (e) => { e.preventDefault(); e.returnValue = ''; };
    const safe = () => window.removeEventListener('beforeunload', warnLeave);

    async function send(blob, type) {
      say(`Turning your voice into text on ${box.dataset.speakWhere || 'this computer'}…`, 'working');
      const body = new FormData();
      body.append('csrf', token ? token.value : '');
      if (box.hasAttribute('data-speak-timed')) body.append('timed', '1');
      body.append('file', new File([blob], `speak.${/mp4/.test(type) ? 'm4a' : /ogg/.test(type) ? 'ogg' : 'webm'}`, { type }));
      let id;
      try {
        const r = await fetch('/speak/record', { method: 'POST', body, credentials: 'same-origin' });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'not sent');
        id = j.id;
      } catch (err) {
        say(`The recording could not be sent: ${err.message}. Please try again, or type instead.`, 'bad');
        idle('Record again');
        return;
      }
      for (let i = 0; i < 1800; i += 1) {
        await wait(i < 10 ? 700 : 1500);
        let s;
        try { s = await (await fetch(`/speak/status/${id}`, { credentials: 'same-origin' })).json(); } catch { continue; }
        if (s.state === 'waiting') say('Waiting for another recording to finish, then turning your voice into text…', 'working');
        if (s.state === 'done') {
          field.value = field.value.trim() ? `${field.value.trim()} ${s.text}` : s.text;
          field.dispatchEvent(new Event('input', { bubbles: true }));
          safe(); // the words are in the box; sending the form must not ask
          if (auto.checked && form.reportValidity()) { say(`Sending to ${box.dataset.speakAi || 'Claude'}…`, 'working'); form.requestSubmit(); return; }
          say('Here is what you said. Check it, then send it.', 'ok');
          idle();
          field.focus();
          return;
        }
        if (s.state === 'empty') {
          say('No speech was heard in that recording. Nothing was sent. Record again, or type instead.', 'bad');
          idle('Record again');
          return;
        }
        if (s.state === 'failed') { say(s.message || 'Your voice could not be turned into text.', 'bad'); idle('Record again'); return; }
      }
      say('This is taking very long. Please type instead.', 'bad');
      idle();
    }

    // Before the first download, ask once.
    const agreed = () => {
      const words = box.dataset.speakFirst;
      let said = false;
      try { said = localStorage.getItem('lo-voice-download') === 'yes'; } catch { /* asked again next time */ }
      if (!words || said) return true;
      if (!window.confirm(words)) return false;
      try { localStorage.setItem('lo-voice-download', 'yes'); } catch { /* asked again next time */ }
      return true;
    };

    start.addEventListener('click', async () => {
      let stream;
      say('');
      if (!agreed()) return;
      start.dataset.micAsked = ''; // refresh.js waits for the answer
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch {
        say(navigator.userAgent.includes('OwnbuddyApp/')
          ? 'Ownbuddy may not use the microphone. Open System Settings, then Privacy and Security, then Microphone, and switch on Ownbuddy. Then press Speak again.'
          : 'Ownbuddy cannot use the microphone. Allow it in your browser’s site settings (the icon left of the address), then press Speak again.', 'bad');
        idle('Try again');
        return;
      } finally { delete start.dataset.micAsked; }
      const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const chunks = [];
      dropped = false;
      recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      recorder.addEventListener('dataavailable', (e) => { if (e.data.size) chunks.push(e.data); });
      recorder.addEventListener('stop', () => {
        stream.getTracks().forEach((t) => t.stop());
        const mime = recorder.mimeType || type || 'audio/webm';
        recorder = null;
        if (dropped) { safe(); say('Recording cancelled. Nothing was sent.'); idle(); return; }
        rec.hidden = true; hint.hidden = true;
        box.classList.remove('is-recording');
        send(new Blob(chunks, { type: mime }), mime).finally(safe); // a warning until the words are here or it failed
      });
      const t0 = Date.now();
      const tick = () => { const s = Math.floor((Date.now() - t0) / 1000); clock.textContent = `Recording ${pad(Math.floor(s / 60))}:${pad(s % 60)}`; };
      recorder.start(1000);
      tick();
      timer = setInterval(tick, 1000);
      window.addEventListener('beforeunload', warnLeave);
      start.disabled = true; auto.disabled = true; rec.hidden = false; hint.hidden = false;
      box.classList.add('is-recording');
      stop.focus();
    });

    stop.addEventListener('click', () => { if (recorder) { clearInterval(timer); recorder.stop(); } });
    cancel.addEventListener('click', () => { if (recorder) { dropped = true; clearInterval(timer); recorder.stop(); } });
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && recorder) { e.preventDefault(); cancel.click(); } });
  });
})();
