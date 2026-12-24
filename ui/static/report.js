// Adds the size of this window to a problem report. The page works without it; the size is then left out.
document.addEventListener('submit', function (e) {
  var field = e.target.querySelector && e.target.querySelector('input[name="screen"]');
  if (field) field.value = window.innerWidth + 'x' + window.innerHeight;
});
