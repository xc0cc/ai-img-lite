import {
  API_SETTING_DEFAULTS,
  exportProvidersCatalog,
  isValidHttpUrl,
  mergeImportedProviders,
  normalizeApiSettings,
} from './apiCatalog.js'
import { DEFAULT_DOWNLOAD_OPTIONS, normalizeDownloadOptions } from './imageExport.js'
import { t, normalizeLocale } from '../i18n/index.js'

export const MIGRATION_FORMAT_APP = 'image-processor'
export const MIGRATION_FORMAT_VERSION = 1

export const MIGRATION_SECTIONS = [
  { key: 'apiProviders', get label() { return t('migration.sections.apiProviders.label') }, get desc() { return t('migration.sections.apiProviders.desc') } },
  { key: 'apiParams', get label() { return t('migration.sections.apiParams.label') }, get desc() { return t('migration.sections.apiParams.desc') } },
  { key: 'prompts', get label() { return t('migration.sections.prompts.label') }, get desc() { return t('migration.sections.prompts.desc') } },
  { key: 'preferences', get label() { return t('migration.sections.preferences.label') }, get desc() { return t('migration.sections.preferences.desc') } },
]

export const API_PARAM_KEYS = [
  'retry429',
  'retryRules',
  'retryCount',
  'timeoutSec',
  'concurrency',
  'editBatchMode',
  'generationCount',
  'generationSize',
  'imageParamPreset',
  'openaiSize',
  'openaiResolution',
  'openaiQuality',
  'openaiBackground',
  'openaiOutputFormat',
  'openaiOutputCompression',
  'openaiModeration',
  'googleAspectRatio',
  'googleImageSize',
]

export const DEFAULT_PROMPT_PRESETS = {
  edit: {
    name: '默认图生图',
    mode: 'edit',
    systemPrompt: '',
    userPrompt: 'Please enhance this image.',
    locked: false,
  },
  generate: {
    name: '默认文生图',
    mode: 'generate',
    systemPrompt: '',
    userPrompt: '',
    locked: false,
  },
}

function normalizePresetRecord(raw) {
  if (!raw || typeof raw !== 'object') return null
  const name = String(raw.name || '').trim()
  if (!name) return null
  const mode = raw.mode === 'generate' ? 'generate' : 'edit'
  const isDefault = name === DEFAULT_PROMPT_PRESETS[mode].name
  const sys = String(raw.systemPrompt || '').trim()
  const user = String(raw.userPrompt || '')
  const mergedUser = sys ? [sys, user.trim()].filter(Boolean).join('\n\n') : user
  return {
    name,
    mode,
    systemPrompt: '',
    userPrompt: mergedUser,
    locked: isDefault ? false : Boolean(raw.locked),
  }
}

function normalizeProviderId(value, index) {
  const str = String(value || '').trim()
  return str || `provider-import-${index + 1}`
}

function normalizeIncomingProviders(rawProviders) {
  if (!Array.isArray(rawProviders)) return []
  const usedIds = new Set()
  const normalized = []
  rawProviders.forEach((provider, index) => {
    if (!provider || typeof provider !== 'object') return
    const url = String(provider.url || '').trim().replace(/\/+$/, '')
    if (!url || !isValidHttpUrl(url)) return
    let id = normalizeProviderId(provider.id, index)
    if (usedIds.has(id)) {
      id = `${id}-${index + 1}`
    }
    usedIds.add(id)
    const models = Array.isArray(provider.models) ? provider.models : []
    normalized.push({
      id,
      name: String(provider.name || '').trim() || new URL(url).hostname || t('common.serviceFallback', { index: index + 1 }),
      url,
      apiKey: String(provider.apiKey || ''),
      models,
      selectedModelId: String(provider.selectedModelId || ''),
    })
  })
  return normalized
}

export function buildMigrationBundle(snapshot = {}, options = {}) {
  const requested = options.sections || {
    apiProviders: true,
    apiParams: true,
    prompts: true,
    preferences: true,
  }
  const includeApiKey = Boolean(options.includeApiKey)
  const sections = {}

  if (requested.apiProviders && snapshot.apiSettings) {
    const exported = JSON.parse(
      exportProvidersCatalog(snapshot.apiSettings.providers || [], { includeApiKey })
    )
    const sourceProviders = Array.isArray(snapshot.apiSettings.providers)
      ? snapshot.apiSettings.providers
      : []
    const urlToSource = new Map(
      sourceProviders
        .filter(p => p && String(p.url || '').trim())
        .map(p => [String(p.url).trim().replace(/\/+$/, '').toLowerCase(), p])
    )
    const providers = exported.providers.map((p) => {
      const src = urlToSource.get(String(p.url || '').trim().replace(/\/+$/, '').toLowerCase())
      return {
        ...(src?.id ? { id: String(src.id) } : {}),
        ...p,
        ...(src?.selectedModelId ? { selectedModelId: String(src.selectedModelId) } : {}),
      }
    })
    sections.apiProviders = {
      activeProviderId: String(snapshot.apiSettings.activeProviderId || ''),
      providers,
    }
  }

  if (requested.apiParams && snapshot.apiSettings) {
    const params = {}
    for (const key of API_PARAM_KEYS) {
      if (snapshot.apiSettings[key] !== undefined) {
        params[key] = key === 'retryRules' && snapshot.apiSettings[key] && typeof snapshot.apiSettings[key] === 'object'
          ? { ...snapshot.apiSettings[key] }
          : snapshot.apiSettings[key]
      }
    }
    sections.apiParams = params
  }

  if (requested.prompts && Array.isArray(snapshot.promptPresets)) {
    sections.prompts = snapshot.promptPresets
      .map(normalizePresetRecord)
      .filter(Boolean)
  }

  if (requested.preferences && snapshot.preferences && typeof snapshot.preferences === 'object') {
    const p = snapshot.preferences
    const normLocale = normalizeLocale(p.locale)
    sections.preferences = {
      darkMode: Boolean(p.darkMode),
      ...(normLocale ? { locale: normLocale } : {}),
      mode: p.mode === 'generate' ? 'generate' : 'edit',
      modeOrder: p.modeOrder === 'generate-first' ? 'generate-first' : 'edit-first',
      uploadMaxEdge: Math.max(0, Number(p.uploadMaxEdge) || 0),
      downloadOptions: normalizeDownloadOptions(p.downloadOptions || DEFAULT_DOWNLOAD_OPTIONS),
      apiAdvancedOpen: Boolean(p.apiAdvancedOpen),
    }
  }

  return {
    app: MIGRATION_FORMAT_APP,
    version: MIGRATION_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    sections,
  }
}

export function parseMigrationBundle(rawInput) {
  let parsed
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim()
    if (!trimmed) throw new Error(t('migration.errEmpty'))
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      throw new Error(t('migration.errInvalidJson'))
    }
  } else {
    parsed = rawInput
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error(t('migration.errUnrecognized'))
  }

  let sections = null
  let isLegacyProviders = false

  if (parsed.sections && typeof parsed.sections === 'object' && !Array.isArray(parsed.sections)) {
    sections = parsed.sections
  } else if (Array.isArray(parsed)) {
    sections = { apiProviders: { providers: parsed } }
    isLegacyProviders = true
  } else if (Array.isArray(parsed.providers)) {
    sections = { apiProviders: { providers: parsed.providers } }
    isLegacyProviders = true
  } else {
    throw new Error(t('migration.errInvalidStructure'))
  }

  const normalizedSections = {}
  const availableSections = {}
  let providerCount = 0
  let modelCount = 0
  let hasApiKeys = false
  let promptCount = 0
  let hasApiParams = false
  let hasPreferences = false

  // apiProviders
  const rawApiProviders = sections.apiProviders
  const incomingProviders = Array.isArray(rawApiProviders)
    ? rawApiProviders
    : (Array.isArray(rawApiProviders?.providers) ? rawApiProviders.providers : null)
  if (incomingProviders && incomingProviders.length) {
    const valid = normalizeIncomingProviders(incomingProviders)
    if (valid.length) {
      normalizedSections.apiProviders = {
        activeProviderId: typeof rawApiProviders?.activeProviderId === 'string'
          ? rawApiProviders.activeProviderId
          : '',
        providers: valid,
      }
      availableSections.apiProviders = true
      providerCount = valid.length
      modelCount = valid.reduce((sum, p) => sum + (Array.isArray(p.models) ? p.models.length : 0), 0)
      hasApiKeys = valid.some(p => Boolean(String(p.apiKey || '').trim()))
    }
  }

  // apiParams
  if (sections.apiParams && typeof sections.apiParams === 'object' && !Array.isArray(sections.apiParams)) {
    const params = {}
    for (const key of API_PARAM_KEYS) {
      if (sections.apiParams[key] !== undefined) {
        params[key] = sections.apiParams[key]
      }
    }
    if (Object.keys(params).length) {
      normalizedSections.apiParams = params
      availableSections.apiParams = true
      hasApiParams = true
    }
  }

  // prompts
  if (Array.isArray(sections.prompts) && sections.prompts.length) {
    const normalizedPrompts = sections.prompts
      .map(normalizePresetRecord)
      .filter(Boolean)
    if (normalizedPrompts.length) {
      normalizedSections.prompts = normalizedPrompts
      availableSections.prompts = true
      promptCount = normalizedPrompts.length
    }
  }

  // preferences
  if (sections.preferences && typeof sections.preferences === 'object' && !Array.isArray(sections.preferences)) {
    normalizedSections.preferences = { ...sections.preferences }
    availableSections.preferences = true
    hasPreferences = true
  }

  if (!Object.keys(availableSections).length) {
    throw new Error(t('migration.errNoValidSections'))
  }

  return {
    bundle: {
      app: parsed.app || MIGRATION_FORMAT_APP,
      version: parsed.version || MIGRATION_FORMAT_VERSION,
      exportedAt: parsed.exportedAt || null,
      sections: normalizedSections,
    },
    isLegacyProviders,
    availableSections,
    summary: {
      providerCount,
      modelCount,
      hasApiKeys,
      promptCount,
      hasApiParams,
      hasPreferences,
    },
  }
}

export function applyApiSettingsMigration(currentSettings, sections = {}, selectedSections = {}, mode = 'merge') {
  const base = currentSettings || {}
  const working = {
    ...API_SETTING_DEFAULTS,
    ...base,
    providers: Array.isArray(base.providers)
      ? base.providers.map(p => ({ ...p, models: Array.isArray(p.models) ? p.models.map(m => ({ ...m })) : [] }))
      : [],
  }
  const stats = {
    addedProviders: 0,
    mergedProviders: 0,
    addedModels: 0,
    overwrittenProviders: false,
    updatedParams: false,
  }

  if (selectedSections.apiProviders && sections.apiProviders?.providers?.length) {
    if (mode === 'overwrite') {
      const normalizedList = normalizeIncomingProviders(sections.apiProviders.providers)
      if (normalizedList.length) {
        working.providers = normalizedList
        const preferredId = sections.apiProviders.activeProviderId
        const nextActive = normalizedList.find(p => p.id === preferredId) || normalizedList[0]
        working.activeProviderId = nextActive.id
        working.baseUrl = nextActive.url
        working.apiKey = nextActive.apiKey
        working.model = nextActive.selectedModelId || nextActive.models[0]?.id || ''
        stats.overwrittenProviders = true
      }
    } else {
      const merged = mergeImportedProviders(working.providers, sections.apiProviders.providers)
      working.providers = merged.providers
      stats.addedProviders = merged.addedProviders
      stats.mergedProviders = merged.mergedProviders
      stats.addedModels = merged.addedModels
    }
  }

  if (selectedSections.apiParams && sections.apiParams && typeof sections.apiParams === 'object') {
    for (const key of API_PARAM_KEYS) {
      if (sections.apiParams[key] !== undefined) {
        working[key] = sections.apiParams[key]
      }
    }
    stats.updatedParams = true
  }

  const nextSettings = normalizeApiSettings(working)
  return { nextSettings, stats }
}

export function applyPromptPresetsMigration(currentPresets = [], incomingPresets = [], mode = 'merge') {
  const existing = (Array.isArray(currentPresets) ? currentPresets : [])
    .map(normalizePresetRecord)
    .filter(Boolean)
  const incoming = (Array.isArray(incomingPresets) ? incomingPresets : [])
    .map(normalizePresetRecord)
    .filter(Boolean)

  if (!incoming.length) {
    return { nextPresets: existing, added: 0, skipped: 0 }
  }

  if (mode === 'overwrite') {
    const next = []
    const seen = new Set()
    for (const preset of incoming) {
      const key = `${preset.mode}::${preset.name}`
      if (seen.has(key)) continue
      seen.add(key)
      next.push(preset)
    }
    for (const m of ['edit', 'generate']) {
      if (!next.some(p => p.mode === m)) {
        next.push({ ...DEFAULT_PROMPT_PRESETS[m] })
      }
    }
    return { nextPresets: next, added: next.length, skipped: 0 }
  }

  const next = existing.map(p => ({ ...p }))
  const existingKeys = new Set(next.map(p => `${p.mode}::${p.name}`))
  let added = 0
  let skipped = 0
  for (const preset of incoming) {
    const key = `${preset.mode}::${preset.name}`
    if (existingKeys.has(key)) {
      skipped++
      continue
    }
    existingKeys.add(key)
    next.push(preset)
    added++
  }
  return { nextPresets: next, added, skipped }
}

export function applyPreferencesMigration(currentPrefs = {}, incomingPrefs = {}) {
  const next = {
    darkMode: Boolean(currentPrefs.darkMode),
    ...(normalizeLocale(currentPrefs.locale) ? { locale: normalizeLocale(currentPrefs.locale) } : {}),
    mode: currentPrefs.mode === 'generate' ? 'generate' : 'edit',
    modeOrder: currentPrefs.modeOrder === 'generate-first' ? 'generate-first' : 'edit-first',
    uploadMaxEdge: Math.max(0, Number(currentPrefs.uploadMaxEdge) || 0),
    downloadOptions: normalizeDownloadOptions(currentPrefs.downloadOptions || DEFAULT_DOWNLOAD_OPTIONS),
    apiAdvancedOpen: Boolean(currentPrefs.apiAdvancedOpen),
  }

  if (!incomingPrefs || typeof incomingPrefs !== 'object') return next

  if (typeof incomingPrefs.darkMode === 'boolean') next.darkMode = incomingPrefs.darkMode
  const incomingLocale = normalizeLocale(incomingPrefs.locale)
  if (incomingLocale) next.locale = incomingLocale
  if (incomingPrefs.mode === 'edit' || incomingPrefs.mode === 'generate') next.mode = incomingPrefs.mode
  if (incomingPrefs.modeOrder === 'edit-first' || incomingPrefs.modeOrder === 'generate-first') {
    next.modeOrder = incomingPrefs.modeOrder
  }
  if (incomingPrefs.uploadMaxEdge !== undefined && Number.isFinite(Number(incomingPrefs.uploadMaxEdge))) {
    next.uploadMaxEdge = Math.max(0, Math.round(Number(incomingPrefs.uploadMaxEdge)))
  }
  if (incomingPrefs.downloadOptions && typeof incomingPrefs.downloadOptions === 'object') {
    next.downloadOptions = normalizeDownloadOptions(incomingPrefs.downloadOptions)
  }
  if (typeof incomingPrefs.apiAdvancedOpen === 'boolean') {
    next.apiAdvancedOpen = incomingPrefs.apiAdvancedOpen
  }
  return next
}
