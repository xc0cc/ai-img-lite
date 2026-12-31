import { getCurrentScope, onScopeDispose, ref, watch } from 'vue'
import { createDefaultApiSettings, normalizeApiSettings } from '../utils/apiCatalog.js'

const STORAGE_KEY = 'image-processor-api-settings'

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return normalizeApiSettings(JSON.parse(raw))
  } catch { /* ignore */ }
  return createDefaultApiSettings()
}

function serializeSettingsForStorage(settingsObj) {
  // apiKey 已按服务商存放在 providers[].apiKey，落盘时移除顶层冗余副本
  const { apiKey: _redundantTopLevelKey, ...rest } = settingsObj || {}
  return JSON.stringify(rest)
}

export function useApiSettings() {
  const settings = ref(load())

  let timer = null
  let syncingFromStorage = false

  function flush() {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    try {
      localStorage.setItem(STORAGE_KEY, serializeSettingsForStorage(settings.value))
    } catch { /* ignore */ }
  }

  function onStorage(e) {
    if (e.key !== STORAGE_KEY || !e.newValue) return
    try {
      const next = normalizeApiSettings(JSON.parse(e.newValue))
      syncingFromStorage = true
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      settings.value = next
    } catch { /* ignore */ }
    finally {
      syncingFromStorage = false
    }
  }

  watch(settings, () => {
    if (syncingFromStorage) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      try {
        localStorage.setItem(STORAGE_KEY, serializeSettingsForStorage(settings.value))
      } catch { /* ignore */ }
    }, 300)
  }, { deep: true })

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage)
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    if (getCurrentScope()) {
      onScopeDispose(() => {
        window.removeEventListener('storage', onStorage)
        window.removeEventListener('pagehide', flush)
        window.removeEventListener('beforeunload', flush)
        if (timer) flush()
      })
    }
  }

  function reset() {
    settings.value = createDefaultApiSettings()
    flush()
  }

  return { settings, reset, flush }
}
