import { computed, ref } from 'vue'
import zh from './locales/zh.js'
import en from './locales/en.js'

export const LOCALE_STORAGE_KEY = 'locale'
export const SUPPORTED_LOCALES = ['zh', 'en']

const MESSAGES = { zh, en }

export const DEFAULT_WORKSPACE_RAW_NAME = '默认工作区'
export const DEFAULT_EDIT_PRESET_RAW_NAME = '默认图生图'
export const DEFAULT_GENERATE_PRESET_RAW_NAME = '默认文生图'

function safeReadStorage(key) {
  try {
    if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      return localStorage.getItem(key)
    }
  } catch { /* ignore */ }
  return null
}

function safeWriteStorage(key, value) {
  try {
    if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value)
    }
  } catch { /* ignore */ }
}

export function normalizeLocale(raw) {
  if (typeof raw !== 'string') return null
  const val = raw.trim().toLowerCase()
  if (val === 'zh' || val.startsWith('zh-') || val.startsWith('zh_')) return 'zh'
  if (val === 'en' || val.startsWith('en-') || val.startsWith('en_')) return 'en'
  return null
}

export function resolveInitialLocale() {
  const saved = normalizeLocale(safeReadStorage(LOCALE_STORAGE_KEY))
  if (saved) return saved
  if (typeof window !== 'undefined' && typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    return /^en\b/i.test(navigator.language.trim()) ? 'en' : 'zh'
  }
  return 'zh'
}

export const locale = ref(resolveInitialLocale())
export const isEn = computed(() => locale.value === 'en')

export function syncDocumentLang(targetLocale = locale.value) {
  if (typeof document === 'undefined' || !document.documentElement) return
  document.documentElement.lang = targetLocale === 'en' ? 'en' : 'zh-CN'
}

export function initLocale() {
  const next = resolveInitialLocale()
  locale.value = next
  syncDocumentLang(next)
  return next
}

export function setLocale(next, { persist = true } = {}) {
  const normalized = next === 'en' ? 'en' : next === 'zh' ? 'zh' : null
  if (!normalized) return locale.value
  locale.value = normalized
  if (persist) {
    safeWriteStorage(LOCALE_STORAGE_KEY, normalized)
  }
  syncDocumentLang(normalized)
  return normalized
}

export function toggleLocale() {
  return setLocale(locale.value === 'zh' ? 'en' : 'zh')
}

function getByPath(obj, path) {
  if (!obj || !path) return undefined
  const parts = String(path).split('.')
  let cur = obj
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = cur[part]
  }
  return cur
}

function formatMessage(template, params) {
  if (Array.isArray(template)) return template
  if (typeof template === 'function') {
    return template(params || {})
  }
  if (typeof template !== 'string') return ''
  if (!params || typeof params !== 'object') return template
  return template.replace(/\{(\w+)\}/g, (match, key) => (
    Object.prototype.hasOwnProperty.call(params, key) && params[key] !== undefined && params[key] !== null
      ? String(params[key])
      : match
  ))
}

export function t(key, params) {
  const active = MESSAGES[locale.value] || zh
  let entry = getByPath(active, key)
  if (entry === undefined && active !== zh) {
    entry = getByPath(zh, key)
  }
  if (entry === undefined) return key
  return formatMessage(entry, params)
}

export function displayWorkspaceName(name) {
  if (name === DEFAULT_WORKSPACE_RAW_NAME) return t('workspace.defaultName')
  return name
}

export function displayPresetName(name, mode) {
  if (name === DEFAULT_EDIT_PRESET_RAW_NAME) return t('prompt.defaultEditName')
  if (name === DEFAULT_GENERATE_PRESET_RAW_NAME) return t('prompt.defaultGenerateName')
  if (!name && mode === 'edit') return t('prompt.defaultEditName')
  if (!name && mode === 'generate') return t('prompt.defaultGenerateName')
  return name
}

export function isCancelError(errOrMsg) {
  if (!errOrMsg) return false
  if (typeof errOrMsg === 'string') {
    const s = errOrMsg.trim()
    return s === '已取消' || s === 'Cancelled' || s === 'Canceled' || s === t('common.cancelled')
  }
  if (errOrMsg.code === 'CANCELLED') return true
  if (typeof DOMException !== 'undefined' && errOrMsg instanceof DOMException && errOrMsg.name === 'AbortError') {
    return true
  }
  if (errOrMsg.name === 'AbortError') return true
  const msg = String(errOrMsg.message || '').trim()
  return msg === '已取消' || msg === 'Cancelled' || msg === 'Canceled' || msg === t('common.cancelled')
}

export function createCancelError() {
  const err = new Error(t('common.cancelled'))
  err.code = 'CANCELLED'
  return err
}
