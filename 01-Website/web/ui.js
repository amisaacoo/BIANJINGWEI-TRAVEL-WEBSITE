const icons = {
  filter: '<path d="M3 7h18M3 12h18M3 17h18M8 5v4m8 1v4m-6 1v4"/>',
  moon: '<path d="M20.5 14.3A8.8 8.8 0 0 1 9.7 3.5a8.8 8.8 0 1 0 10.8 10.8Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  move: '<path d="M12 3v18M3 12h18M9 6l3-3 3 3m-6 12 3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3"/>',
  pause: '<path d="M9 5v14m6-14v14"/>',
  play: '<path d="m8 5 12 7-12 7z"/>',
  plus: '<path d="M5 12h14m-7-7v14"/>', minus: '<path d="M5 12h14"/>',
  target: '<circle cx="12" cy="12" r="5"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/>',
  shuffle: '<path d="M3 6h3c4 0 6 12 11 12h4m-3-3 3 3-3 3M3 18h3c1.5 0 2.8-1.8 3.9-4m3.8-4.5C14.7 7.5 15.9 6 17 6h4m-3-3 3 3-3 3"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  expand: '<path d="M9 4H4v5m11-5h5v5M9 20H4v-5m11 5h5v-5"/>',
  shrink: '<path d="M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5"/>',
  left: '<path d="m10 5-7 7 7 7M3 12h18"/>', right: '<path d="m14 5 7 7-7 7M3 12h18"/>',
};
export function setIcon(node, name) {
  node.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
}
document.querySelectorAll('[data-icon]').forEach(node => setIcon(node, node.dataset.icon));

const byId = id => document.getElementById(id);

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const button = document.querySelector('#theme');
  if (!button) return;
  const label = theme === 'dark' ? '切换浅色主题' : '切换深色主题';
  button.setAttribute('aria-label', label);
  button.title = label;
  setIcon(button.firstElementChild, theme === 'dark' ? 'sun' : 'moon');
}
try { applyTheme(localStorage.getItem('bjw-theme') === 'dark' ? 'dark' : 'light'); }
catch { applyTheme('light'); }
document.querySelector('#theme')?.addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(theme);
  try { localStorage.setItem('bjw-theme', theme); } catch { /* This session can still switch themes. */ }
});
