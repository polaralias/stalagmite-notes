import styles from './split-shell.css?inline';

export function installSplitTheme(theme) {
  const style = document.createElement('style');
  style.textContent = styles;
  document.head.append(style);

  const key = 'workspace-split-theme';
  const stored = localStorage.getItem(key);
  theme.value = ['system', 'light', 'dark'].includes(stored) ? stored : 'dark';
  const media = matchMedia('(prefers-color-scheme: dark)');
  function apply() {
    const value = theme.value === 'system' ? media.matches ? 'dark' : 'light' : theme.value;
    document.documentElement.dataset.theme = value;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', value === 'dark' ? '#09090a' : '#f5f5f3');
  }
  theme.addEventListener('change', () => {
    localStorage.setItem(key, theme.value);
    apply();
  });
  media.addEventListener('change', apply);
  apply();
}
