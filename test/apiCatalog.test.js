import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createDefaultApiSettings,
  exportProvidersCatalog,
  isValidHttpUrl,
  mergeImportedProviders,
  normalizeApiSettings,
} from '../src/utils/apiCatalog.js'

test('creates independent default provider catalogs', () => {
  const first = createDefaultApiSettings()
  const second = createDefaultApiSettings()

  first.providers[0].name = 'changed'
  first.providers[0].apiKey = 'sk-first'
  first.providers[0].models[0].name = 'renamed'

  assert.equal(second.providers.length, 1)
  assert.equal(second.providers[0].id, 'openai')
  assert.equal(second.providers[0].name, 'OpenAI')
  assert.equal(second.activeProviderId, 'openai')
  assert.equal(second.baseUrl, 'https://api.openai.com')
  assert.equal(second.providers[0].apiKey, '')
  assert.equal(second.providers[0].models[0].name, 'gpt-image-2')
  assert.equal(second.generationCount, 1)
  assert.equal(second.generationSize, '1024x1024')
})

test('migrates legacy custom Base URL and selected model', () => {
  const settings = normalizeApiSettings({
    baseUrl: 'https://images.example.com/',
    model: 'new-image-model',
    apiKey: 'secret',
  })

  const active = settings.providers.find(provider => provider.id === settings.activeProviderId)
  assert.equal(active.url, 'https://images.example.com/')
  assert.equal(active.name, 'images.example.com')
  assert.equal(active.apiKey, 'secret')
  assert.deepEqual(active.models, [{ id: 'new-image-model', name: 'new-image-model', apiMode: 'images' }])
  assert.equal(settings.model, 'new-image-model')
  assert.equal(settings.apiKey, 'secret')
})

test('normalizes stored model catalogs and custom display names', () => {
  const settings = normalizeApiSettings({
    activeProviderId: 'custom',
    providers: [{
      id: 'custom',
      name: '工作室',
      url: 'https://studio.example.com',
      selectedModelId: 'model-b',
      models: [
        { id: 'model-a', name: '快速模型' },
        { id: 'model-b', name: '精细模型' },
        { id: 'model-b', name: '重复项' },
      ],
    }],
  })

  assert.equal(settings.providers.length, 1)
  assert.deepEqual(settings.providers[0].models, [
    { id: 'model-a', name: '快速模型', apiMode: 'images' },
    { id: 'model-b', name: '精细模型', apiMode: 'images' },
  ])
  assert.equal(settings.model, 'model-b')
})

test('binds apiMode per model and inherits legacy top-level apiMode', () => {
  const settings = normalizeApiSettings({
    activeProviderId: 'custom',
    apiMode: 'chat',
    providers: [{
      id: 'custom',
      name: '工作室',
      url: 'https://studio.example.com',
      selectedModelId: 'chat-img',
      models: [
        { id: 'legacy-model', name: '旧模型' },
        { id: 'edit-img', name: '编辑模型', apiMode: 'images' },
        { id: 'chat-img', name: '对话生图', apiMode: 'chat' },
      ],
    }],
  })

  assert.deepEqual(settings.providers[0].models, [
    { id: 'legacy-model', name: '旧模型', apiMode: 'chat' },
    { id: 'edit-img', name: '编辑模型', apiMode: 'images' },
    { id: 'chat-img', name: '对话生图', apiMode: 'chat' },
  ])
  assert.equal(settings.apiMode, 'chat')
})

test('keeps apiKey isolated per provider and migrates legacy top-level apiKey only to active provider', () => {
  const migrated = normalizeApiSettings({
    activeProviderId: 'p1',
    apiKey: 'legacy-key',
    providers: [
      { id: 'p1', name: '服务 A', url: 'https://a.example.com', apiKey: '', models: [] },
      { id: 'p2', name: '服务 B', url: 'https://b.example.com', apiKey: 'key-b', models: [] },
    ],
  })

  assert.equal(migrated.providers[0].apiKey, 'legacy-key')
  assert.equal(migrated.providers[1].apiKey, 'key-b')
  assert.equal(migrated.apiKey, 'legacy-key')

  const preserved = normalizeApiSettings({
    activeProviderId: 'p2',
    apiKey: 'stale-top-level-key',
    providers: [
      { id: 'p1', name: '服务 A', url: 'https://a.example.com', apiKey: 'key-a', models: [] },
      { id: 'p2', name: '服务 B', url: 'https://b.example.com', apiKey: 'key-b', models: [] },
    ],
  })

  assert.equal(preserved.providers[0].apiKey, 'key-a')
  assert.equal(preserved.providers[1].apiKey, 'key-b')
  assert.equal(preserved.apiKey, 'key-b')
})

test('exportProvidersCatalog omits apiKey by default and includes it when requested', () => {
  const providers = [{
    id: 'custom',
    name: 'Example API',
    url: 'https://api.example.com/',
    apiKey: 'sk-secret-key',
    models: [{ id: 'gpt-image-2', name: 'gpt-image-2', apiMode: 'images' }],
    selectedModelId: 'gpt-image-2',
  }]

  const withoutKey = JSON.parse(exportProvidersCatalog(providers))
  assert.equal(withoutKey.version, 1)
  assert.equal(withoutKey.providers[0].url, 'https://api.example.com')
  assert.equal('apiKey' in withoutKey.providers[0], false)

  const withKey = JSON.parse(exportProvidersCatalog(providers, { includeApiKey: true }))
  assert.equal(withKey.providers[0].apiKey, 'sk-secret-key')
})

test('mergeImportedProviders appends new providers, merges models, and preserves existing apiKeys', () => {
  const existing = [{
    id: 'p1',
    name: 'Example API',
    url: 'https://api.example.com',
    apiKey: 'existing-key',
    models: [{ id: 'gpt-image-2', name: 'gpt-image-2', apiMode: 'images' }],
    selectedModelId: 'gpt-image-2',
  }]

  const incoming = JSON.stringify({
    version: 1,
    providers: [
      {
        name: '示例重命名',
        url: 'https://api.example.com/',
        apiKey: 'incoming-should-not-overwrite',
        models: [
          { id: 'gpt-image-2', name: '重复模型', apiMode: 'chat' },
          { id: 'gemini-img', name: 'Gemini 图', apiMode: 'chat' },
        ],
      },
      {
        name: '新服务商',
        url: 'https://new.example.com',
        apiKey: 'new-key',
        models: [{ id: 'model-x', name: 'Model X', apiMode: 'images' }],
      },
    ],
  })

  const result = mergeImportedProviders(existing, incoming)
  assert.equal(result.addedProviders, 1)
  assert.equal(result.mergedProviders, 1)
  assert.equal(result.addedModels, 2)
  assert.equal(result.providers.length, 2)
  assert.equal(result.providers[0].name, 'Example API')
  assert.equal(result.providers[0].apiKey, 'existing-key')
  assert.deepEqual(result.providers[0].models.map(m => m.id), ['gpt-image-2', 'gemini-img'])
  assert.equal(result.providers[0].models[1].apiMode, 'chat')
  assert.equal(result.providers[1].url, 'https://new.example.com')
  assert.equal(result.providers[1].apiKey, 'new-key')

  assert.throws(() => mergeImportedProviders(existing, '{bad json'), /JSON 格式无效/)
})

test('isValidHttpUrl accepts only http and https URLs', () => {
  assert.equal(isValidHttpUrl('https://api.example.com'), true)
  assert.equal(isValidHttpUrl('http://127.0.0.1:11434'), true)
  assert.equal(isValidHttpUrl(''), false)
  assert.equal(isValidHttpUrl('ftp://example.com'), false)
  assert.equal(isValidHttpUrl('not-a-url'), false)
})

test('normalizes unified concurrency with default 9 and 1-20 clamp', () => {
  const def = createDefaultApiSettings()
  assert.equal(def.concurrency, 9)

  const clampedHigh = normalizeApiSettings({ concurrency: 99 })
  assert.equal(clampedHigh.concurrency, 20)

  const clampedLow = normalizeApiSettings({ concurrency: 0 })
  assert.equal(clampedLow.concurrency, 1)
})

test('normalizes image parameter presets and falls back for invalid values', () => {
  const def = createDefaultApiSettings()
  assert.equal(def.imageParamPreset, 'none')
  assert.equal(def.openaiSize, 'auto')
  assert.equal(def.openaiResolution, '1K')
  assert.equal(def.openaiQuality, 'auto')
  assert.equal(def.openaiBackground, 'auto')
  assert.equal(def.openaiOutputFormat, 'auto')
  assert.equal(def.openaiOutputCompression, 100)
  assert.equal(def.openaiModeration, 'auto')
  assert.equal(def.googleAspectRatio, 'auto')
  assert.equal(def.googleImageSize, 'auto')

  const valid = normalizeApiSettings({
    imageParamPreset: 'google',
    openaiSize: '1536x1024',
    openaiResolution: '4K',
    openaiQuality: 'high',
    googleAspectRatio: '16:9',
    googleImageSize: '4K',
  })
  assert.equal(valid.imageParamPreset, 'google')
  assert.equal(valid.openaiSize, '1536x1024')
  assert.equal(valid.openaiResolution, '4K')
  assert.equal(valid.openaiQuality, 'high')
  assert.equal(valid.googleAspectRatio, '16:9')
  assert.equal(valid.googleImageSize, '4K')

  const valid32 = normalizeApiSettings({
    imageParamPreset: 'google',
    googleAspectRatio: '3:2',
  })
  assert.equal(valid32.googleAspectRatio, '3:2')

  const valid23 = normalizeApiSettings({
    imageParamPreset: 'google',
    googleAspectRatio: '2:3',
  })
  assert.equal(valid23.googleAspectRatio, '2:3')

  const validOpenAi169 = normalizeApiSettings({
    imageParamPreset: 'openai',
    openaiSize: '1536x864',
  })
  assert.equal(validOpenAi169.openaiSize, '1536x864')

  const validOpenAi916 = normalizeApiSettings({
    imageParamPreset: 'openai',
    openaiSize: '864x1536',
  })
  assert.equal(validOpenAi916.openaiSize, '864x1536')

  const validOpenAi43 = normalizeApiSettings({
    imageParamPreset: 'openai',
    openaiSize: '1280x960',
  })
  assert.equal(validOpenAi43.openaiSize, '1280x960')

  const validOpenAi34 = normalizeApiSettings({
    imageParamPreset: 'openai',
    openaiSize: '960x1280',
  })
  assert.equal(validOpenAi34.openaiSize, '960x1280')

  const validXHigh = normalizeApiSettings({ imageParamPreset: 'openai', openaiQuality: 'xhigh' })
  assert.equal(validXHigh.openaiQuality, 'xhigh')
  const validMax = normalizeApiSettings({ imageParamPreset: 'openai', openaiQuality: 'max' })
  assert.equal(validMax.openaiQuality, 'max')

  const invalid = normalizeApiSettings({
    imageParamPreset: 'unknown',
    openaiSize: '999x999',
    openaiResolution: '8K',
    openaiQuality: 'ultra',
    openaiBackground: 'invalid',
    openaiOutputFormat: 'bmp',
    openaiOutputCompression: 999,
    openaiModeration: 'strict',
    googleAspectRatio: '7:11',
    googleImageSize: '8K',
  })
  assert.equal(invalid.imageParamPreset, 'none')
  assert.equal(invalid.openaiSize, 'auto')
  assert.equal(invalid.openaiResolution, '1K')
  assert.equal(invalid.openaiQuality, 'auto')
  assert.equal(invalid.openaiBackground, 'auto')
  assert.equal(invalid.openaiOutputFormat, 'auto')
  assert.equal(invalid.openaiOutputCompression, 100)
  assert.equal(invalid.openaiModeration, 'auto')
  assert.equal(invalid.googleAspectRatio, 'auto')
  assert.equal(invalid.googleImageSize, 'auto')

  for (const ratio of ['4:5', '5:4', '21:9', '4:1', '1:4', '8:1', '1:8']) {
    const res = normalizeApiSettings({ googleAspectRatio: ratio })
    assert.equal(res.googleAspectRatio, ratio)
  }
  const lowRes = normalizeApiSettings({ googleImageSize: '512px' })
  assert.equal(lowRes.googleImageSize, '512px')
})

test('OPENAI_SIZE_BY_RESOLUTION entries are multiples of 16 within 4K pixel budget', async () => {
  const { OPENAI_SIZE_BY_RESOLUTION } = await import('../src/utils/apiCatalog.js')
  const MAX_PIXELS = 3840 * 2160
  for (const [tier, mapping] of Object.entries(OPENAI_SIZE_BY_RESOLUTION)) {
    for (const [base, value] of Object.entries(mapping)) {
      const [w, h] = value.split('x').map(Number)
      assert.equal(w % 16, 0, `${tier} ${base} -> ${value} width not multiple of 16`)
      assert.equal(h % 16, 0, `${tier} ${base} -> ${value} height not multiple of 16`)
      assert.ok(w * h <= MAX_PIXELS, `${tier} ${base} -> ${value} exceeds 4K pixel budget`)
    }
  }
})

test('remembers and exports imageParamPreset per model and migrates legacy top-level preset', () => {
  const remembered = normalizeApiSettings({
    activeProviderId: 'custom',
    imageParamPreset: 'none',
    providers: [{
      id: 'custom',
      name: '工作室',
      url: 'https://studio.example.com',
      selectedModelId: 'gemini-img',
      models: [
        { id: 'gpt-img', name: 'GPT', apiMode: 'images', imageParamPreset: 'openai' },
        { id: 'gemini-img', name: 'Gemini', apiMode: 'chat', imageParamPreset: 'google' },
      ],
    }],
  })
  assert.equal(remembered.imageParamPreset, 'google')
  assert.equal(remembered.providers[0].models[0].imageParamPreset, 'openai')
  assert.equal(remembered.providers[0].models[1].imageParamPreset, 'google')

  const exported = JSON.parse(exportProvidersCatalog(remembered.providers))
  assert.equal(exported.providers[0].models[0].imageParamPreset, 'openai')
  assert.equal(exported.providers[0].models[1].imageParamPreset, 'google')

  const migrated = normalizeApiSettings({
    activeProviderId: 'custom',
    imageParamPreset: 'openai',
    providers: [{
      id: 'custom',
      name: '工作室',
      url: 'https://studio.example.com',
      selectedModelId: 'legacy-img',
      models: [{ id: 'legacy-img', name: 'Legacy', apiMode: 'images' }],
    }],
  })
  assert.equal(migrated.imageParamPreset, 'openai')
  assert.equal(migrated.providers[0].models[0].imageParamPreset, 'openai')
})

test('normalizes timeoutSec and editBatchMode with safe defaults and bounds', () => {
  const def = createDefaultApiSettings()
  assert.equal(def.timeoutSec, 120)
  assert.equal(def.editBatchMode, 'each')

  const valid = normalizeApiSettings({ timeoutSec: 300, editBatchMode: 'multi' })
  assert.equal(valid.timeoutSec, 300)
  assert.equal(valid.editBatchMode, 'multi')

  const clamped = normalizeApiSettings({ timeoutSec: 5, editBatchMode: 'invalid' })
  assert.equal(clamped.timeoutSec, 15)
  assert.equal(clamped.editBatchMode, 'each')
})

test('normalizes retryRules with safe defaults and boolean overrides', () => {
  const def = createDefaultApiSettings()
  assert.deepEqual(def.retryRules, {
    rateLimit: true,
    gateway: true,
    server500: true,
    networkTimeout: true,
    noImage: true,
    badRequest400: false,
    other: false,
  })

  const custom = normalizeApiSettings({
    retryRules: { badRequest400: true, noImage: false, server500: 'invalid' },
  })
  assert.equal(custom.retryRules.badRequest400, true)
  assert.equal(custom.retryRules.noImage, false)
  assert.equal(custom.retryRules.server500, true)
  assert.equal(custom.retryRules.rateLimit, true)
  assert.equal(custom.retryRules.other, false)
})
