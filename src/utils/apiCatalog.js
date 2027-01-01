export const DEFAULT_PROVIDERS = [
  {
    id: 'openai',
    name: 'OpenAI',
    url: 'https://api.openai.com',
    apiKey: '',
    models: [{ id: 'gpt-image-2', name: 'gpt-image-2', apiMode: 'images' }],
    selectedModelId: 'gpt-image-2',
  },
]

export const IMAGE_PARAM_PRESETS = ['none', 'openai', 'google']
export const OPENAI_SIZES = ['auto', '1024x1024', '1536x864', '864x1536', '1280x960', '960x1280', '1536x1024', '1024x1536']
export const OPENAI_RESOLUTIONS = ['1K', '2K', '4K']
export const OPENAI_SIZE_BY_RESOLUTION = {
  '1K': {
    '1024x1024': '1024x1024',
    '1536x864': '1536x864',
    '864x1536': '864x1536',
    '1280x960': '1280x960',
    '960x1280': '960x1280',
    '1536x1024': '1536x1024',
    '1024x1536': '1024x1536',
  },
  '2K': {
    '1024x1024': '2048x2048',
    '1536x864': '2560x1440',
    '864x1536': '1440x2560',
    '1280x960': '2048x1536',
    '960x1280': '1536x2048',
    '1536x1024': '2304x1536',
    '1024x1536': '1536x2304',
  },
  '4K': {
    '1024x1024': '2880x2880',
    '1536x864': '3840x2160',
    '864x1536': '2160x3840',
    '1280x960': '3264x2448',
    '960x1280': '2448x3264',
    '1536x1024': '3456x2304',
    '1024x1536': '2304x3456',
  },
}

export function resolveOpenAiPixelSize(baseSize, resolution = '1K') {
  if (!baseSize || baseSize === 'auto') return undefined
  const tier = OPENAI_SIZE_BY_RESOLUTION[resolution] || OPENAI_SIZE_BY_RESOLUTION['1K']
  return tier[baseSize] || baseSize
}

export const OPENAI_QUALITIES = ['auto', 'low', 'medium', 'high', 'xhigh', 'max']
export const OPENAI_BACKGROUNDS = ['auto', 'opaque', 'transparent']
export const OPENAI_OUTPUT_FORMATS = ['auto', 'png', 'webp', 'jpeg', 'svg', 'gif']
export const OPENAI_MODERATIONS = ['auto', 'low']
export const GOOGLE_ASPECT_RATIOS = ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '4:5', '5:4', '21:9', '4:1', '1:4', '8:1', '1:8']
export const GOOGLE_IMAGE_SIZES = ['auto', '512px', '1K', '2K', '4K']
export const REQUEST_TIMEOUT_OPTIONS = [60, 120, 180, 300]
export const EDIT_BATCH_MODES = ['each', 'multi']

import { t } from '../i18n/index.js'

export const DEFAULT_RETRY_RULES = {
  rateLimit: true,
  gateway: true,
  server500: true,
  networkTimeout: true,
  noImage: true,
  badRequest400: false,
  other: false,
}

export const RETRY_RULE_OPTIONS = [
  { key: 'rateLimit', get label() { return t('api.retryRule.rateLimit.label') }, get desc() { return t('api.retryRule.rateLimit.desc') } },
  { key: 'gateway', get label() { return t('api.retryRule.gateway.label') }, get desc() { return t('api.retryRule.gateway.desc') } },
  { key: 'server500', get label() { return t('api.retryRule.server500.label') }, get desc() { return t('api.retryRule.server500.desc') } },
  { key: 'networkTimeout', get label() { return t('api.retryRule.networkTimeout.label') }, get desc() { return t('api.retryRule.networkTimeout.desc') } },
  { key: 'noImage', get label() { return t('api.retryRule.noImage.label') }, get desc() { return t('api.retryRule.noImage.desc') } },
  { key: 'badRequest400', get label() { return t('api.retryRule.badRequest400.label') }, get desc() { return t('api.retryRule.badRequest400.desc') } },
  { key: 'other', get label() { return t('api.retryRule.other.label') }, get desc() { return t('api.retryRule.other.desc') } },
]

export function normalizeRetryRules(rules) {
  const src = rules && typeof rules === 'object' ? rules : {}
  const out = {}
  for (const key of Object.keys(DEFAULT_RETRY_RULES)) {
    out[key] = typeof src[key] === 'boolean' ? src[key] : DEFAULT_RETRY_RULES[key]
  }
  return out
}

export const API_SETTING_DEFAULTS = {
  activeProviderId: 'openai',
  baseUrl: 'https://api.openai.com',
  apiKey: '',
  model: 'gpt-image-2',
  apiMode: 'images',
  retry429: true,
  retryRules: { ...DEFAULT_RETRY_RULES },
  retryCount: 10,
  timeoutSec: 120,
  concurrency: 9,
  editBatchMode: 'each',
  generationCount: 1,
  generationSize: '1024x1024',
  imageParamPreset: 'none',
  openaiSize: 'auto',
  openaiResolution: '1K',
  openaiQuality: 'auto',
  openaiBackground: 'auto',
  openaiOutputFormat: 'auto',
  openaiOutputCompression: 100,
  openaiModeration: 'auto',
  googleAspectRatio: 'auto',
  googleImageSize: 'auto',
}

function normalizeChoice(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback
}

function clampInt(value, min, max, fallback) {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.min(max, Math.max(min, Math.round(num)))
}

function cloneProviders(providers = DEFAULT_PROVIDERS) {
  return providers.map(provider => ({
    ...provider,
    apiKey: String(provider.apiKey || ''),
    models: provider.models.map(model => ({ ...model })),
  }))
}

function normalizeApiMode(mode, fallback = 'images') {
  return mode === 'chat' || mode === 'images' ? mode : fallback
}

function normalizeModels(models, fallbackApiMode = 'images') {
  if (!Array.isArray(models)) return []
  const seen = new Set()
  const normalized = []
  for (const model of models) {
    const id = typeof model === 'string' ? model.trim() : String(model?.id || '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    const entry = {
      id,
      name: String(typeof model === 'string' ? model : (model.name || model.label || id)).trim() || id,
      apiMode: normalizeApiMode(typeof model === 'string' ? undefined : model.apiMode, fallbackApiMode),
    }
    const preset = typeof model === 'string' ? undefined : model.imageParamPreset
    if (IMAGE_PARAM_PRESETS.includes(preset)) {
      entry.imageParamPreset = preset
    }
    normalized.push(entry)
  }
  return normalized
}

function providerNameFromUrl(url) {
  try {
    return new URL(url).hostname || t('common.customService')
  } catch {
    return t('common.customService')
  }
}

export function createDefaultApiSettings() {
  return {
    ...API_SETTING_DEFAULTS,
    providers: cloneProviders(),
  }
}

export function normalizeApiSettings(value = {}) {
  const settings = { ...API_SETTING_DEFAULTS, ...value }
  const fallbackApiMode = normalizeApiMode(value.apiMode, 'images')
  let providers

  if (Array.isArray(value.providers) && value.providers.length) {
    providers = value.providers.map((provider, index) => {
      const models = normalizeModels(provider.models, fallbackApiMode)
      const selectedModelId = models.some(model => model.id === provider.selectedModelId)
        ? provider.selectedModelId
        : models[0]?.id || ''
      return {
        id: String(provider.id || `provider-${index + 1}`),
        name: String(provider.name || providerNameFromUrl(provider.url)).trim() || t('common.serviceFallback', { index: index + 1 }),
        url: String(provider.url || '').trim(),
        apiKey: String(provider.apiKey || ''),
        models,
        selectedModelId,
      }
    }).filter(provider => provider.url)
  } else {
    providers = cloneProviders()
  }

  if (!providers.length) providers = cloneProviders()

  let activeProvider = providers.find(provider => provider.id === value.activeProviderId)
    || providers.find(provider => provider.url === value.baseUrl)

  if (!activeProvider && value.baseUrl) {
    activeProvider = {
      id: 'migrated-custom',
      name: providerNameFromUrl(value.baseUrl),
      url: String(value.baseUrl).trim(),
      apiKey: '',
      models: [],
      selectedModelId: '',
    }
    providers.push(activeProvider)
  }

  activeProvider ||= providers[0]

  const legacyModel = String(value.model || '').trim()
  if (legacyModel && !activeProvider.models.some(model => model.id === legacyModel)) {
    activeProvider.models.push({ id: legacyModel, name: legacyModel, apiMode: fallbackApiMode })
  }
  if (legacyModel) activeProvider.selectedModelId = legacyModel

  // 兼容旧数据：若当前服务商未单独存 Key，则将顶层旧 apiKey 迁入当前服务商
  const legacyApiKey = String(value.apiKey || '')
  if (!activeProvider.apiKey && legacyApiKey) {
    activeProvider.apiKey = legacyApiKey
  }

  const activeModelId = activeProvider.selectedModelId || activeProvider.models[0]?.id || ''
  const activeModel = activeProvider.models.find(model => model.id === activeModelId)

  const fallbackPreset = normalizeChoice(settings.imageParamPreset, IMAGE_PARAM_PRESETS, API_SETTING_DEFAULTS.imageParamPreset)
  let resolvedPreset = fallbackPreset
  if (activeModel) {
    if (IMAGE_PARAM_PRESETS.includes(activeModel.imageParamPreset)) {
      resolvedPreset = activeModel.imageParamPreset
    } else if (fallbackPreset !== 'none') {
      activeModel.imageParamPreset = fallbackPreset
    }
  }

  return {
    ...settings,
    concurrency: clampInt(settings.concurrency, 1, 20, API_SETTING_DEFAULTS.concurrency),
    generationCount: clampInt(settings.generationCount, 1, 20, API_SETTING_DEFAULTS.generationCount),
    retryCount: clampInt(settings.retryCount, 1, 30, API_SETTING_DEFAULTS.retryCount),
    retryRules: normalizeRetryRules(settings.retryRules),
    timeoutSec: clampInt(settings.timeoutSec, 15, 600, API_SETTING_DEFAULTS.timeoutSec),
    editBatchMode: normalizeChoice(settings.editBatchMode, EDIT_BATCH_MODES, API_SETTING_DEFAULTS.editBatchMode),
    imageParamPreset: resolvedPreset,
    openaiSize: normalizeChoice(settings.openaiSize, OPENAI_SIZES, API_SETTING_DEFAULTS.openaiSize),
    openaiResolution: normalizeChoice(settings.openaiResolution, OPENAI_RESOLUTIONS, API_SETTING_DEFAULTS.openaiResolution),
    openaiQuality: normalizeChoice(settings.openaiQuality, OPENAI_QUALITIES, API_SETTING_DEFAULTS.openaiQuality),
    openaiBackground: normalizeChoice(settings.openaiBackground, OPENAI_BACKGROUNDS, API_SETTING_DEFAULTS.openaiBackground),
    openaiOutputFormat: normalizeChoice(settings.openaiOutputFormat, OPENAI_OUTPUT_FORMATS, API_SETTING_DEFAULTS.openaiOutputFormat),
    openaiOutputCompression: clampInt(settings.openaiOutputCompression, 0, 100, API_SETTING_DEFAULTS.openaiOutputCompression),
    openaiModeration: normalizeChoice(settings.openaiModeration, OPENAI_MODERATIONS, API_SETTING_DEFAULTS.openaiModeration),
    googleAspectRatio: normalizeChoice(settings.googleAspectRatio, GOOGLE_ASPECT_RATIOS, API_SETTING_DEFAULTS.googleAspectRatio),
    googleImageSize: normalizeChoice(settings.googleImageSize, GOOGLE_IMAGE_SIZES, API_SETTING_DEFAULTS.googleImageSize),
    providers,
    activeProviderId: activeProvider.id,
    baseUrl: activeProvider.url,
    apiKey: activeProvider.apiKey,
    model: activeModelId,
    apiMode: normalizeApiMode(activeModel?.apiMode, fallbackApiMode),
  }
}

function normalizeProviderUrlKey(url) {
  return String(url || '').trim().replace(/\/+$/, '').toLowerCase()
}

export function isValidHttpUrl(url) {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function exportProvidersCatalog(providers = [], options = {}) {
  const includeApiKey = Boolean(options.includeApiKey)
  const list = Array.isArray(providers) ? providers : []

  const payload = {
    version: 1,
    providers: list
      .filter(provider => provider && String(provider.url || '').trim())
      .map(provider => {
        const entry = {
          name: String(provider.name || providerNameFromUrl(provider.url)).trim(),
          url: String(provider.url).trim().replace(/\/+$/, ''),
          models: normalizeModels(provider.models, 'images').map(m => {
            const modelEntry = {
              id: m.id,
              name: m.name,
              apiMode: m.apiMode,
            }
            if (IMAGE_PARAM_PRESETS.includes(m.imageParamPreset)) {
              modelEntry.imageParamPreset = m.imageParamPreset
            }
            return modelEntry
          }),
        }
        const key = String(provider.apiKey || '')
        if (includeApiKey && key) {
          entry.apiKey = key
        }
        return entry
      }),
  }

  return JSON.stringify(payload, null, 2)
}

export function mergeImportedProviders(existingProviders = [], rawInput) {
  let parsed
  if (typeof rawInput === 'string') {
    try {
      parsed = JSON.parse(rawInput)
    } catch {
      throw new Error(t('api.invalidCatalogJson'))
    }
  } else {
    parsed = rawInput
  }

  const incomingList = Array.isArray(parsed)
    ? parsed
    : (Array.isArray(parsed?.providers) ? parsed.providers : null)

  if (!incomingList || !incomingList.length) {
    throw new Error(t('api.noValidProviders'))
  }

  const resultProviders = (Array.isArray(existingProviders) ? existingProviders : []).map((provider, index) => {
    const models = normalizeModels(provider.models, 'images')
    return {
      id: String(provider.id || `provider-${index + 1}`),
      name: String(provider.name || providerNameFromUrl(provider.url)).trim() || t('common.serviceFallback', { index: index + 1 }),
      url: String(provider.url || '').trim().replace(/\/+$/, ''),
      apiKey: String(provider.apiKey || ''),
      models,
      selectedModelId: models.some(m => m.id === provider.selectedModelId)
        ? provider.selectedModelId
        : models[0]?.id || '',
    }
  })

  let addedProviders = 0
  let mergedProviders = 0
  let addedModels = 0
  let validIncomingCount = 0

  incomingList.forEach((rawProvider, index) => {
    if (!rawProvider || typeof rawProvider !== 'object') return
    const cleanUrl = String(rawProvider.url || '').trim().replace(/\/+$/, '')
    if (!cleanUrl || !isValidHttpUrl(cleanUrl)) return

    validIncomingCount++
    const urlKey = normalizeProviderUrlKey(cleanUrl)
    const incomingModels = normalizeModels(rawProvider.models, normalizeApiMode(rawProvider.apiMode, 'images'))
    const incomingKey = String(rawProvider.apiKey || '').trim()

    const existing = resultProviders.find(p => normalizeProviderUrlKey(p.url) === urlKey)
    if (existing) {
      let touched = false
      if (!existing.apiKey && incomingKey) {
        existing.apiKey = incomingKey
        touched = true
      }
      for (const model of incomingModels) {
        if (!existing.models.some(m => m.id === model.id)) {
          existing.models.push(model)
          addedModels++
          touched = true
        }
      }
      if (!existing.selectedModelId && existing.models.length) {
        existing.selectedModelId = existing.models[0].id
      }
      if (touched) mergedProviders++
    } else {
      const nextProvider = {
        id: `provider-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`,
        name: String(rawProvider.name || providerNameFromUrl(cleanUrl)).trim() || providerNameFromUrl(cleanUrl),
        url: cleanUrl,
        apiKey: incomingKey,
        models: incomingModels,
        selectedModelId: incomingModels[0]?.id || '',
      }
      resultProviders.push(nextProvider)
      addedProviders++
      addedModels += incomingModels.length
    }
  })

  if (!validIncomingCount) {
    throw new Error(t('api.noValidProviders'))
  }

  return {
    providers: resultProviders,
    addedProviders,
    mergedProviders,
    addedModels,
  }
}
