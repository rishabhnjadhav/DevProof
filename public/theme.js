(function () {
  try {
    var raw = localStorage.getItem('devproof.settings.v1');
    var theme = 'system';
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed.theme === 'string') theme = parsed.theme;
    }
    var dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    var root = document.documentElement;
    root.classList.toggle('dark', dark);
    root.style.colorScheme = dark ? 'dark' : 'light';
  } catch (e) {}
})();
