// Next up: keys A, S, L and U press the choices on the card, and "Later" is remembered for this visit. The page works
// without this file. Loaded after keys.js, so a key it has used (g then s) is left alone.
(function () {
  var STORE = 'ownbuddy-focus-later';
  var chord = 0; // when "g" was pressed: the next key belongs to keys.js

  function typing(el) {
    if (!el || !el.tagName) return false;
    var tag = el.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable === true;
  }

  document.addEventListener('DOMContentLoaded', function () {
    var root = document.querySelector('[data-focus]');
    if (!root) return;

    // A confirmed change comes back without ?skip=, so the numbers are kept here (today only) and put back.
    var day = root.getAttribute('data-today');
    var url = new URL(window.location.href);
    try {
      if (url.searchParams.has('skip')) {
        sessionStorage.setItem(STORE, JSON.stringify({ day: day, skip: url.searchParams.get('skip') }));
      } else {
        var kept = JSON.parse(sessionStorage.getItem(STORE) || 'null');
        if (kept && kept.day === day && /^\d{1,6}(,\d{1,6})*$/.test(kept.skip)) {
          url.searchParams.set('skip', kept.skip);
          window.location.replace(url.href);
          return;
        }
      }
    } catch (e) { /* private window: Later lasts until the next change */ }

    root.classList.add('rf-js'); // shows the key hints

    document.addEventListener('keydown', function (e) {
      if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
      var help = document.getElementById('keys-help');
      if (help && !help.hidden) return;
      var k = String(e.key).toLowerCase();
      var after = Date.now() - chord < 1500;
      chord = k === 'g' && !after ? Date.now() : 0;
      if (after || !/^[aslu]$/.test(k)) return;
      var target = root.querySelector('[data-key="' + k + '"]');
      if (target) { e.preventDefault(); target.click(); }
    });
  });
})();
