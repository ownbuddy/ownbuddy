// Phone pages only. Every page works without this.
(function () {
  // The bar around the page follows the theme that theme.js set (the two colours are --bg of the look).
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta && document.documentElement.getAttribute('data-theme') === 'dark') meta.setAttribute('content', '#0e1424');
  // Opened from the icon: the steps for adding it are not needed.
  if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) {
    document.querySelectorAll('[data-icon-steps]').forEach(function (el) { el.hidden = true; });
  }
  // The worker only has the "Your Mac cannot be reached" page.
  if (navigator.serviceWorker) navigator.serviceWorker.register('/phone-sw.js').catch(function () {});
})();
