// Pipeline selection tray: shows how many rows are ticked and un-hides the select all box.
// Without this file the tray still works; it just says "Nothing selected yet".
(function () {
  document.addEventListener('DOMContentLoaded', function () {
    var count = document.getElementById('tray-count');
    var boxes = document.querySelectorAll('input.pick');
    if (!count || boxes.length === 0) return;
    var all = document.querySelector('input.select-all');
    function update() {
      var n = 0;
      boxes.forEach(function (b) { if (b.checked) n++; });
      count.textContent = n === 0 ? 'Nothing selected yet' : n + ' selected';
      count.classList.toggle('has-picks', n > 0);
      if (all) all.checked = n === boxes.length;
    }
    boxes.forEach(function (b) { b.addEventListener('change', update); });
    if (all) {
      all.hidden = false;
      all.addEventListener('change', function () { boxes.forEach(function (b) { b.checked = all.checked; }); update(); });
    }
    update();
  });
})();
