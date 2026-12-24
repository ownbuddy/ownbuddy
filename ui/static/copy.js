(function () {
  document.addEventListener('DOMContentLoaded', function () {
    var buttons = document.querySelectorAll('button.copy');
    buttons.forEach(function (btn) {
      btn.hidden = false;
      var label = btn.textContent;
      btn.addEventListener('click', function () {
        var src = document.getElementById(btn.dataset.copy); // a textarea gives what the person typed into it
        if (!src || !navigator.clipboard) return;
        navigator.clipboard.writeText(typeof src.value === 'string' ? src.value : src.textContent).then(function () {
          btn.textContent = 'Copied';
          setTimeout(function () { btn.textContent = label; }, 2000);
        }, function () {});
      });
    });
  });
})();
