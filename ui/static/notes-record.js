// Record now on a Notes topic page. The Record button records the microphone with MediaRecorder; Stop puts the sound
// into the recording form's file field and sends the form (the founder then confirms, as with an upload).
// "Show live text" is off by default: it uses the browser's speech recognition, which sends the sound to Apple or Google.
(() => {
  const panel = document.getElementById('record-panel');
  const form = document.getElementById('recording-form');
  if (!panel || !form || !window.MediaRecorder || !navigator.mediaDevices || !window.DataTransfer) return;
  const $ = (n) => panel.querySelector(`[data-record="${n}"]`);
  const start = $('start');
  const stop = $('stop');
  const state = $('state');
  const liveBox = $('live');
  const liveOut = $('live-out');
  const liveField = form.querySelector('[data-record="live-field"]');
  const fileInput = form.querySelector('input[type="file"]');
  // Not in the Mac app: macOS closes an app that listens without its own permission for this, and the sound would go to Apple.
  const inApp = /OwnbuddyApp\//.test(navigator.userAgent);
  const Speech = inApp ? undefined : window.SpeechRecognition || window.webkitSpeechRecognition;
  panel.hidden = false;
  if (!Speech) { liveBox.disabled = true; liveBox.parentElement.append(inApp ? ' (only in the browser)' : ' (this browser has none)'); }
  if (inApp) $('live-note').textContent = 'The real transcript is made later on this computer.';

  let rec = null;
  let timer = null;
  let speech = null;
  let liveText = '';

  const clock = (t0) => {
    const s = Math.floor((Date.now() - t0) / 1000);
    state.textContent = `Recording ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };
  const warnLeave = (e) => { e.preventDefault(); e.returnValue = ''; };
  let unsent = false; // the file field holds a recording made here that is not sent yet, not a file the person chose
  // The warning stays while that is so: until it is sent, or another file is chosen instead.
  const safe = () => { unsent = false; window.removeEventListener('beforeunload', warnLeave); };
  form.addEventListener('submit', (e) => { if (!e.defaultPrevented && !rec) safe(); });
  fileInput.addEventListener('change', () => { if (!rec) safe(); });

  function liveOn() {
    if (!Speech || speech || !rec) return;
    speech = new Speech();
    speech.continuous = true;
    speech.interimResults = true;
    speech.lang = form.querySelector('[name="lang"]').value === 'ta' ? 'ta-IN' : 'en-US';
    speech.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i += 1) {
        if (e.results[i].isFinal) liveText += `${e.results[i][0].transcript.trim()}\n`;
        else interim += e.results[i][0].transcript;
      }
      liveOut.textContent = `${liveText}${interim}`;
      liveField.value = liveText;
    };
    speech.onend = () => { if (speech && rec && liveBox.checked) speech.start(); }; // the service stops after a pause
    speech.start();
  }
  function liveOff() { const s = speech; speech = null; if (s) s.stop(); }
  liveBox.addEventListener('change', () => (liveBox.checked ? liveOn() : liveOff()));

  start.addEventListener('click', async () => {
    if (unsent && !window.confirm('The last recording is not saved yet. Record again and replace it?')) return;
    let stream;
    start.dataset.micAsked = ''; // refresh.js waits for the answer
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch {
      state.textContent = navigator.userAgent.includes('OwnbuddyApp/')
        ? 'Ownbuddy may not use the microphone. Open System Settings, then Privacy and Security, then Microphone, and switch on Ownbuddy. Then press Record again.'
        : 'The microphone is not allowed. Allow it for this page in the browser and try again.';
      return;
    } finally { delete start.dataset.micAsked; }
    const type = ['audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const chunks = [];
    rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    rec.addEventListener('dataavailable', (e) => { if (e.data.size) chunks.push(e.data); });
    rec.addEventListener('stop', () => {
      stream.getTracks().forEach((t) => t.stop());
      const mime = rec.mimeType || type || 'audio/webm';
      const file = new File(chunks, `recording.${/mp4/.test(mime) ? 'm4a' : 'webm'}`, { type: mime });
      const dt = new DataTransfer();
      dt.items.add(file);
      fileInput.files = dt.files;
      rec = null;
      unsent = true;
      if (!form.reportValidity()) { state.textContent = 'The recording is in the form below. Fill in the marked field and press Add the recording.'; start.disabled = false; return; }
      state.textContent = 'Sending the recording ...';
      form.requestSubmit();
    });
    const t0 = Date.now();
    rec.start(1000);
    clock(t0);
    timer = setInterval(() => clock(t0), 1000);
    window.addEventListener('beforeunload', warnLeave);
    start.disabled = true;
    stop.disabled = false;
    if (liveBox.checked) liveOn();
  });

  stop.addEventListener('click', () => {
    if (!rec) return;
    clearInterval(timer);
    liveOff();
    stop.disabled = true;
    rec.stop();
  });
})();
