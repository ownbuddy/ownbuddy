// Put files back: looks every two seconds whether it is over, then loads the result. While Ownbuddy restarts nothing
// answers; the page stays as it is and looks again.
(function () {
  if (!document.querySelector('[data-restore-wait]')) return;
  setInterval(function () {
    fetch('/restore/state', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (s) { if (s.phase === 'idle') location.replace('/restore'); })
      .catch(function () {});
  }, 2000);
})();
