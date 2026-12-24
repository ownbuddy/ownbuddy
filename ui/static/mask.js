(function () {
  var KEY = 'ownbuddy-ui-mask';
  var root = document.documentElement;
  try { // the choice made under the earlier name is taken over; the old entry stays, for Undo update
    var before = localStorage.getItem('life-ops-ui-mask');
    if (before !== null && localStorage.getItem(KEY) === null) localStorage.setItem(KEY, before);
  } catch (e) {}
  function isOn() {
    try { return localStorage.getItem(KEY) === 'on'; } catch (e) { return false; }
  }
  if (isOn()) root.setAttribute('data-mask', 'on');
  // Tooltips and the tab title cannot be blurred, so they are taken away while masked and put back afterwards.
  function quiet(on) {
    if (!root.dataset.title) root.dataset.title = document.title;
    document.title = on ? 'Ownbuddy' : root.dataset.title;
    document.querySelectorAll(on ? 'main [title]' : 'main [data-title]').forEach(function (el) {
      var from = on ? 'title' : 'data-title';
      el.setAttribute(on ? 'data-title' : 'title', el.getAttribute(from));
      el.removeAttribute(from);
    });
  }
  document.addEventListener('DOMContentLoaded', function () {
    if (isOn()) quiet(true);
    var btn = document.getElementById('mask-toggle');
    if (!btn) return;
    btn.hidden = false;
    btn.setAttribute('aria-pressed', root.getAttribute('data-mask') === 'on' ? 'true' : 'false');
    btn.addEventListener('click', function () {
      var on = root.getAttribute('data-mask') !== 'on';
      if (on) root.setAttribute('data-mask', 'on'); else root.removeAttribute('data-mask');
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      quiet(on);
      try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch (e) {}
    });
  });
})();
