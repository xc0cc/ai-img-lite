import { createApp } from 'vue'
import App from './App.vue'

try {
  if (localStorage.getItem('darkMode') === '1') {
    document.documentElement.classList.add('dark')
  }
} catch { /* ignore */ }

createApp(App).mount('#app')
