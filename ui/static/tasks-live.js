// The Tasks count in the header, kept live: asks /tasks/count every few seconds while the tab is in front and updates
// the badge and its label. Without this file the count is still right on every page load.
(function () {
  var EVERY = 5000;
  var link = null;
  var timer = null;
  function show(n) {
    var badge = link.querySelector('.task-badge');
    var name = n > 0 ? 'Tasks, ' + n + ' need attention' : 'Tasks';
    link.setAttribute('aria-label', name);
    link.setAttribute('title', name);
    if (n > 0) {
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'task-badge';
        badge.setAttribute('aria-hidden', 'true');
        link.appendChild(badge);
      }
      badge.textContent = String(n);
    } else if (badge) {
      badge.remove();
    }
  }
  function check() {
    if (document.hidden) return;
    fetch('/tasks/count', { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        var n = d && typeof d.n === 'number' && d.n >= 0 ? Math.floor(d.n) : null;
        if (n !== null) show(n);
      })
      .catch(function () { /* the server is stopped or restarting: keep the last number */ });
  }
  function start() {
    if (timer === null) timer = setInterval(check, EVERY);
  }
  function stop() {
    if (timer !== null) { clearInterval(timer); timer = null; }
  }
  document.addEventListener('DOMContentLoaded', function () {
    link = document.querySelector('a.tasks-btn');
    if (!link || typeof fetch !== 'function') return;
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { stop(); } else { check(); start(); }
    });
    if (!document.hidden) start();
  });
})();
