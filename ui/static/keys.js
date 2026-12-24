// Keyboard shortcuts: g h Home, g t Today, g p Pipeline, g f Follow-ups, g s Settings, / search, ? help. Ignored while typing.
// Pages work without this file; it only adds the shortcuts and un-hides the help button.
(function () {
  var GO = { h: '/', t: '/career', p: '/career/applications', f: '/career/follow-ups', s: '/settings' };
  var pending = false;
  var timer = null;
  var returnTo = null;

  function typing(el) {
    if (!el || !el.tagName) return false;
    var tag = el.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable === true;
  }

  function panel() { return document.getElementById('keys-help'); }

  function toggleHelp(show) {
    var p = panel();
    if (!p) return;
    if (show === undefined) show = p.hidden;
    p.hidden = !show;
    if (show) {
      returnTo = document.activeElement;
      var close = p.querySelector('button');
      if (close) close.focus();
    } else if (returnTo && returnTo.focus) {
      returnTo.focus();
    }
  }

  function clearChord() { pending = false; if (timer) { clearTimeout(timer); timer = null; } }

  document.addEventListener('DOMContentLoaded', function () {
    var open = document.getElementById('keys-open');
    if (open) { open.hidden = false; open.addEventListener('click', function () { toggleHelp(true); }); }
    var p = panel();
    if (p) {
      p.addEventListener('click', function (e) {
        if (e.target === p || (e.target.closest && e.target.closest('button'))) toggleHelp(false);
      });
    }
  });

  document.addEventListener('keydown', function (e) {
    var p = panel();
    if (e.key === 'Escape' && p && !p.hidden) { toggleHelp(false); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    if (typing(e.target)) return;
    var k = e.key;
    if (pending) {
      clearChord();
      if (Object.prototype.hasOwnProperty.call(GO, k)) { e.preventDefault(); window.location.assign(GO[k]); }
      return;
    }
    if (k === 'g') { pending = true; timer = setTimeout(clearChord, 1500); return; }
    if (k === '?') { e.preventDefault(); toggleHelp(); return; }
    if (k === '/') {
      var box = document.querySelector('main input[type="search"]') || document.querySelector('main input[type="text"]');
      if (box) { e.preventDefault(); box.focus(); if (box.select) box.select(); }
    }
  });
})();
