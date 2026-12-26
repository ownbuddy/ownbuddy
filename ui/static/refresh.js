// A page that says it updates by itself (shell.mjs marks it with noscript[data-refresh]). A reload keeps the whole address
// and the place, also with a #. It waits while the page holds something of the person's that a reload would lose.
(function () {
  var marker = document.querySelector('noscript[data-refresh]');
  var every = marker ? Number(marker.getAttribute('data-refresh')) : 0;
  if (!(every > 0)) return; // nothing is running: the page stays
  var WAIT = 'This page waits because you changed something here. It updates again when you send it or clear it.';
  // A recording, its text on the way, the browser's question about the microphone, or the open phone menu.
  var BUSY = '.speak.is-recording, .speak-status.is-working, [data-record="start"]:disabled, [data-mic-asked], #more-menu:target';
  // The control that had the focus before the reload gets it back, so a keyboard user keeps their place.
  var PLACE = 'ownbuddy-refresh-focus';
  try {
    var kept = JSON.parse(sessionStorage.getItem(PLACE) || 'null');
    sessionStorage.removeItem(PLACE);
    var again = kept && kept.path === location.pathname && document.getElementById(kept.id);
    if (again) again.focus({ preventScroll: true });
  } catch (e) { /* no storage: the page still updates */ }
  function value(el) { return el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value; }
  var first = Array.prototype.filter.call(document.querySelectorAll('input[name], textarea[name], select[name]'), function (el) {
    return !/^(hidden|file|submit|button|reset|image)$/.test(el.type);
  }).map(function (el) { return [el, value(el)]; });
  var left = every; // seconds until the next reload
  var sending = 0; // seconds a sent form still has, so a slow send is not cut off
  var here = 0; // seconds a field the person just went to is left alone
  var line = null;

  function changed() {
    return first.some(function (f) { return value(f[0]) !== f[1]; })
      || Array.prototype.some.call(document.querySelectorAll('input[type="file"]'), function (el) { return el.files && el.files.length > 0; });
  }

  function say(waits) {
    if (waits && !line) {
      line = document.createElement('p');
      line.className = 'note';
      line.textContent = WAIT;
      marker.parentNode.insertBefore(line, marker.nextSibling);
    } else if (!waits && line) {
      line.remove();
      line = null;
    }
  }

  window.addEventListener('submit', function (ev) { // on window: after every other listener had its chance to stop it
    if (ev.defaultPrevented) return;
    sending = 30;
    say(false);
  });

  ['focusin', 'pointerdown', 'keydown'].forEach(function (name) {
    document.addEventListener(name, function () { here = 15; });
  });
  function inField() {
    var el = document.activeElement;
    return Boolean(el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  }

  setInterval(function () {
    if (here > 0) here -= 1;
    if (sending > 0) { sending -= 1; return; }
    var waits = changed();
    say(waits);
    if (waits || (here > 0 && inField()) || document.querySelector(BUSY)) { left = every; return; }
    left -= 1;
    if (left > 0) return;
    left = Math.max(every, 30); // the reload is under way; only if this page is still here much later, ask again
    var has = document.activeElement;
    if (has && has.id) try { sessionStorage.setItem(PLACE, JSON.stringify({ path: location.pathname, id: has.id })); } catch (e) { /* as above */ }
    location.reload();
  }, 1000);
})();
