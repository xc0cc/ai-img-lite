import { createApp } from 'vue'
import App from './App.vue'
import { initLocale } from './i18n/index.js'

try {
  if (localStorage.getItem('darkMode') === '1') {
    document.documentElement.classList.add('dark')
  }
} catch { /* ignore */ }

initLocale()

createApp(App).mount('#app')
