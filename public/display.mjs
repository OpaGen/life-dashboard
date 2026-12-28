export const resolutions = {
  '4:3':['1024×768','1280×960','1600×1200','1920×1440'],
  '5:4':['1280×1024'],
  '16:9':['1280×720','1920×1080','2560×1440','3840×2160'],
  '21:9':['2560×1080','3440×1440','5120×2160'],
};

export function mountDisplay() {
  const format = document.getElementById('display-format');
  const resolution = document.getElementById('display-resolution');
  const key = 'life-dashboard-display-v1';
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
  format.value = Object.hasOwn(resolutions, saved?.format) ? saved.format : 'auto';
  function apply() {
    document.body.dataset.displayFormat = format.value;
    const width = Number(resolution.value.split('×')[0]);
    document.documentElement.style.setProperty('--page-width', width ? `${width}px` : '100%');
    try { localStorage.setItem(key, JSON.stringify({format:format.value, resolution:resolution.value})); } catch {}
    document.dispatchEvent(new Event('dashboard-format-change'));
  }
  function fill(preferred) {
    const values = resolutions[format.value] ?? ['По размеру окна'];
    resolution.replaceChildren(...values.map(value => {
      const option = document.createElement('option');
      option.textContent = value;
      option.value = value;
      return option;
    }));
    if (values.includes(preferred)) resolution.value = preferred;
    else if (format.value === '16:9') resolution.value = '1920×1080';
    else if (format.value === '21:9') resolution.value = '3440×1440';
    resolution.disabled = format.value === 'auto';
    apply();
  }
  format.addEventListener('change', () => fill());
  resolution.addEventListener('change', apply);
  fill(saved?.resolution);
}
