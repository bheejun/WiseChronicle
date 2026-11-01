export type Theme = 'light' | 'dark' | 'system'

// The inline script in index.html applies the stored theme before first paint with the same key and rule.
const KEY = 'wc-theme'
const systemDark = window.matchMedia('(prefers-color-scheme: dark)')

function stored(): Theme {
  try {
    const value = localStorage.getItem(KEY)
    if (value === 'light' || value === 'dark' || value === 'system') return value
  } catch { /* storage blocked: follow the system */ }
  return 'system'
}

let current = stored()

function apply() {
  document.documentElement.classList.toggle('dark', current === 'dark' || (current === 'system' && systemDark.matches))
}

export const getTheme = (): Theme => current

export function setTheme(theme: Theme) {
  current = theme
  try { localStorage.setItem(KEY, theme) } catch { /* storage blocked: the choice lasts until reload */ }
  apply()
}

systemDark.addEventListener('change', apply)
apply()
