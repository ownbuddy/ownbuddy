// A form that was refused keeps what was typed. On submit the fields are kept in this browser tab only (sessionStorage); the
// "Please check this" page and Cancel on a confirm page ask for them back, and the form page fills them in again. Any other page forgets them.
// One thing lasts longer: a pasted job whose sender was sent away (a page with data-keep-job) stays in this tab and is filled in on
// /career until the next score or apply form is sent.
(function () {
  var KEY = 'lo-form', BACK = 'lo-form-back', JOB = 'lo-job';
  var SCORING = /^\/career\/do\/(paste-jobs|ai-evaluate|one-click-start)$/, BOXES = /^(text|url|posting)$/;
  function get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) { /* storage is off: nothing is kept */ } }
  function skip(el) { return !el.name || el.type === 'hidden' || el.type === 'file' || el.type === 'password' || el.type === 'submit' || el.type === 'button'; }
  function read(k) { try { return JSON.parse(get(k)); } catch (e) { return null; } }
  function box(el) { return !skip(el) && BOXES.test(el.name); }
  function open(el) { for (var p = el.parentElement; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true; }
  function place(form) { return Array.prototype.indexOf.call(document.forms, form) + ' ' + form.getAttribute('action'); }

  document.addEventListener('submit', function (ev) {
    var form = ev.target, fields = [];
    if (String(form.method).toLowerCase() !== 'post') return;
    if (form.closest('.confirm') && form.querySelector('input[name="cancel"]')) { set(BACK, 'cancel'); return; } // Cancel: the form page gets its text back
    Array.prototype.forEach.call(form.elements, function (el, i) {
      if (!skip(el)) fields.push([i, el.name, el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value]);
    });
    history.scrollRestoration = 'manual'; // coming back shows this form, not the old scroll place
    var record = { path: location.pathname, form: place(form), fields: fields }, action = form.getAttribute('action');
    if (SCORING.test(action)) { // the kept job is used up; it comes back only if this one is sent away too
      var values = {}, typed = false;
      Array.prototype.forEach.call(form.elements, function (el) {
        if (box(el) && el.value.trim()) { values[el.name] = el.value; typed = true; }
      });
      record.again = Boolean(read(JOB)); // a job was waiting already
      record.job = typed ? { action: action, values: values } : read(JOB); // a bare button carries the job pasted before
      set(JOB, null);
    }
    set(KEY, JSON.stringify(record));
  });

  // Emptying the box by hand is an answer too: the job does not come back.
  document.addEventListener('input', function (ev) {
    var el = ev.target;
    if (get(JOB) && el.form && box(el) && !el.value.trim() && SCORING.test(el.form.getAttribute('action'))) set(JOB, null);
  });

  function restore() {
    var saved = read(KEY), form = null;
    set(KEY, null); set(BACK, null);
    if (!saved || saved.path !== location.pathname) return;
    if (saved.again && saved.job) set(JOB, JSON.stringify(saved.job)); // nothing was started: the job pasted before still waits
    Array.prototype.forEach.call(document.forms, function (f) { if (place(f) === saved.form) form = f; });
    if (!form) return;
    saved.fields.forEach(function (x) {
      var el = form.elements[x[0]];
      if (!el || el.name !== x[1]) return;
      if (typeof x[2] === 'boolean') el.checked = x[2]; else el.value = x[2];
    });
    open(form);
    form.style.scrollMarginTop = '6rem'; // below the fixed top bar
    window.setTimeout(function () { form.scrollIntoView({ block: 'start' }); }, 0);
  }

  // Sent away from a pasted job: it is moved to its own key, which other pages do not forget.
  function keepJob() {
    var saved = read(KEY);
    if (saved && saved.job && document.querySelector('[data-keep-job]')) set(JOB, JSON.stringify(saved.job));
  }

  // The kept job goes back into its own box on /career, unless something is in that box already.
  function fillJob() {
    var job = location.pathname === '/career' ? read(JOB) : null;
    if (!job) return;
    Array.prototype.forEach.call(document.forms, function (f) {
      if (f.getAttribute('action') !== job.action) return;
      var boxes = Array.prototype.filter.call(f.elements, box);
      if (!boxes.length || boxes.some(function (el) { return el.value !== ''; })) return;
      boxes.forEach(function (el) { el.value = job.values[el.name] || ''; });
      open(f);
    });
  }

  // True only when the person came back (our button or the browser's), not when they followed a link here.
  function cameBack(ev) {
    var nav = performance.getEntriesByType('navigation')[0];
    return ev.persisted || Boolean(nav && nav.type === 'back_forward');
  }

  window.addEventListener('pageshow', function (ev) {
    keepJob(); // before the branches below forget the form
    var btn = document.querySelector('[data-go-back]');
    if (btn) {
      btn.hidden = false;
      var note = document.querySelector('[data-go-back-note]');
      if (note && get(KEY)) note.hidden = false;
      set(BACK, '1');
      btn.addEventListener('click', function () { history.back(); });
    } else if (document.querySelector('.confirm-buttons')) set(BACK, '1'); // still deciding: keep the text
    else if (get(BACK) === 'cancel' || (get(BACK) && cameBack(ev))) restore();
    else { set(KEY, null); set(BACK, null); }
    fillJob(); // last, so a form just filled in again is not touched
  });
})();
