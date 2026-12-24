(function () {
  var KEY = 'ownbuddy-ui-theme';
  var root = document.documentElement;
  try { // the choice made under the earlier name is taken over; the old entry stays, for Undo update
    var before = localStorage.getItem('life-ops-ui-theme');
    if (before !== null && localStorage.getItem(KEY) === null) localStorage.setItem(KEY, before);
  } catch (e) {}
  try {
    if (localStorage.getItem(KEY) === 'dark') root.setAttribute('data-theme', 'dark');
  } catch (e) {}
  document.addEventListener('DOMContentLoaded', function () {
    var btn = document.getElementById('theme-toggle');
    if (!btn) return;
    btn.hidden = false;
    btn.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem(KEY, next); } catch (e) {}
    });
  });
})();
