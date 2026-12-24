// A form that was refused keeps what was typed. On submit the fields are kept in this browser tab only (sessionStorage); the
// "Please check this" page and Cancel on a confirm page ask for them back, and the form page fills them in again. Any other page forgets them.
(function () {
  var KEY = 'lo-form', BACK = 'lo-form-back';
  function get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) { /* storage is off: nothing is kept */ } }
  function skip(el) { return !el.name || el.type === 'hidden' || el.type === 'file' || el.type === 'password' || el.type === 'submit' || el.type === 'button'; }
  function place(form) { return Array.prototype.indexOf.call(document.forms, form) + ' ' + form.getAttribute('action'); }

  document.addEventListener('submit', function (ev) {
    var form = ev.target, fields = [];
    if (String(form.method).toLowerCase() !== 'post') return;
    if (form.closest('.confirm') && form.querySelector('input[name="cancel"]')) { set(BACK, 'cancel'); return; } // Cancel: the form page gets its text back
    Array.prototype.forEach.call(form.elements, function (el, i) {
      if (!skip(el)) fields.push([i, el.name, el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value]);
    });
    history.scrollRestoration = 'manual'; // coming back shows this form, not the old scroll place
    set(KEY, JSON.stringify({ path: location.pathname, form: place(form), fields: fields }));
  });

  function restore() {
    var saved = null, form = null;
    try { saved = JSON.parse(get(KEY)); } catch (e) { saved = null; }
    set(KEY, null); set(BACK, null);
    if (!saved || saved.path !== location.pathname) return;
    Array.prototype.forEach.call(document.forms, function (f) { if (place(f) === saved.form) form = f; });
    if (!form) return;
    saved.fields.forEach(function (x) {
      var el = form.elements[x[0]];
      if (!el || el.name !== x[1]) return;
      if (typeof x[2] === 'boolean') el.checked = x[2]; else el.value = x[2];
    });
    for (var p = form.parentElement; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true;
    form.style.scrollMarginTop = '6rem'; // below the fixed top bar
    window.setTimeout(function () { form.scrollIntoView({ block: 'start' }); }, 0);
  }

  // True only when the person came back (our button or the browser's), not when they followed a link here.
  function cameBack(ev) {
    var nav = performance.getEntriesByType('navigation')[0];
    return ev.persisted || Boolean(nav && nav.type === 'back_forward');
  }

  window.addEventListener('pageshow', function (ev) {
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
  });
})();
