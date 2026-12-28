(() => {
  const preferenceKey = 'life-dashboard-theme';
  const colors = {light:'#f3f2eb', dark:'#141c18', cyberpunk:'#100b20', neon:'#090e20', matrix:'#030b06', contrast:'#000000'};
  let theme = 'light';
  try {
    const saved = localStorage.getItem(preferenceKey);
    if (Object.hasOwn(colors, saved)) theme = saved;
  } catch {}
  const root = document.documentElement;
  root.dataset.theme = theme;
  document.addEventListener('DOMContentLoaded', () => {
    const select = document.getElementById('theme-select');
    const themeColor = document.querySelector('meta[name="theme-color"]');
    function reflectTheme() {
      root.dataset.theme = theme;
      select.value = theme;
      themeColor.content = colors[theme];
      document.dispatchEvent(new Event('dashboard-theme-change'));
    }
    function choose(value) {
      if (!Object.hasOwn(colors, value)) return;
      theme = value;
      reflectTheme();
      try { localStorage.setItem(preferenceKey, theme); } catch {}
    }
    reflectTheme();
    select.addEventListener('change', () => choose(select.value));
    window.addEventListener('storage', event => {
      if (event.key === preferenceKey && Object.hasOwn(colors, event.newValue)) {
        theme = event.newValue;
        reflectTheme();
      }
    });
  });
})();
