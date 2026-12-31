import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyApiSettingsMigration,
  applyPreferencesMigration,
  applyPromptPresetsMigration,
  buildMigrationBundle,
  parseMigrationBundle,
} from '../src/utils/dataMigration.js'
import { createDefaultApiSettings } from '../src/utils/apiCatalog.js'

test('buildMigrationBundle exports selected sections and strips apiKey by default', () => {
  const apiSettings = createDefaultApiSettings()
  apiSettings.providers[0].apiKey = 'sk-secret-value'
  apiSettings.concurrency = 5

  const promptPresets = [
    { name: '默认图生图', mode: 'edit', systemPrompt: '', userPrompt: 'enhance', locked: false },
    { name: '人像精修', mode: 'edit', systemPrompt: '', userPrompt: 'retouch', locked: true },
  ]
  const preferences = {
    darkMode: true,
    mode: 'generate',
    modeOrder: 'generate-first',
    uploadMaxEdge: 2048,
    downloadOptions: { format: 'image/webp', quality: 0.9, namePrefix: 'ai_' },
    apiAdvancedOpen: true,
  }

  const bundleWithoutKey = buildMigrationBundle(
    { apiSettings, promptPresets, preferences },
    { sections: { apiProviders: true, apiParams: true, prompts: true, preferences: true }, includeApiKey: false }
  )

  assert.equal(bundleWithoutKey.app, 'image-processor')
  assert.equal(bundleWithoutKey.version, 1)
  assert.equal(bundleWithoutKey.sections.apiProviders.providers[0].apiKey, undefined)
  assert.equal(bundleWithoutKey.sections.apiParams.concurrency, 5)
  assert.equal(bundleWithoutKey.sections.prompts.length, 2)
  assert.equal(bundleWithoutKey.sections.prompts[1].locked, true)
  assert.equal(bundleWithoutKey.sections.preferences.darkMode, true)
  assert.equal(bundleWithoutKey.sections.preferences.uploadMaxEdge, 2048)

  const bundleWithKey = buildMigrationBundle(
    { apiSettings, promptPresets, preferences },
    { sections: { apiProviders: true, apiParams: false, prompts: false, preferences: false }, includeApiKey: true }
  )
  assert.equal(bundleWithKey.sections.apiProviders.providers[0].apiKey, 'sk-secret-value')
  assert.equal(bundleWithKey.sections.apiParams, undefined)
  assert.equal(bundleWithKey.sections.prompts, undefined)
  assert.equal(bundleWithKey.sections.preferences, undefined)
})

test('parseMigrationBundle handles new format and legacy provider catalogs', () => {
  const legacyJson = JSON.stringify({
    version: 1,
    providers: [
      { name: 'Custom', url: 'https://api.example.com', models: [{ id: 'm1', name: 'M1', apiMode: 'images' }] },
    ],
  })
  const legacyParsed = parseMigrationBundle(legacyJson)
  assert.equal(legacyParsed.isLegacyProviders, true)
  assert.equal(legacyParsed.availableSections.apiProviders, true)
  assert.equal(legacyParsed.availableSections.prompts, undefined)
  assert.equal(legacyParsed.summary.providerCount, 1)
  assert.equal(legacyParsed.summary.modelCount, 1)
  assert.equal(legacyParsed.summary.hasApiKeys, false)

  const legacyArrayParsed = parseMigrationBundle([
    { name: 'Relay', url: 'https://relay.example.com', apiKey: 'sk-123', models: [] },
  ])
  assert.equal(legacyArrayParsed.summary.providerCount, 1)
  assert.equal(legacyArrayParsed.summary.hasApiKeys, true)

  assert.throws(() => parseMigrationBundle('not-json'), /JSON 格式无效/)
  assert.throws(() => parseMigrationBundle({ app: 'image-processor', sections: {} }), /没有可导入的有效配置模块/)
})

test('applyApiSettingsMigration supports merge and overwrite modes', () => {
  const current = createDefaultApiSettings()
  current.providers[0].apiKey = 'sk-existing'
  current.concurrency = 9

  const incomingSections = {
    apiProviders: {
      activeProviderId: 'custom-1',
      providers: [
        {
          id: 'custom-1',
          name: 'Relay',
          url: 'https://relay.example.com',
          apiKey: 'sk-relay',
          selectedModelId: 'gpt-image-2.5',
          models: [{ id: 'gpt-image-2.5', name: 'gpt-image-2.5', apiMode: 'images' }],
        },
      ],
    },
    apiParams: {
      concurrency: 4,
      timeoutSec: 180,
      generationCount: 3,
    },
  }

  const merged = applyApiSettingsMigration(
    current,
    incomingSections,
    { apiProviders: true, apiParams: true },
    'merge'
  )
  assert.equal(merged.nextSettings.providers.length, 2)
  assert.equal(merged.nextSettings.providers[0].apiKey, 'sk-existing')
  assert.equal(merged.nextSettings.concurrency, 4)
  assert.equal(merged.nextSettings.timeoutSec, 180)
  assert.equal(merged.nextSettings.generationCount, 3)
  assert.equal(merged.stats.addedProviders, 1)

  const overwritten = applyApiSettingsMigration(
    current,
    incomingSections,
    { apiProviders: true, apiParams: false },
    'overwrite'
  )
  assert.equal(overwritten.nextSettings.providers.length, 1)
  assert.equal(overwritten.nextSettings.activeProviderId, 'custom-1')
  assert.equal(overwritten.nextSettings.model, 'gpt-image-2.5')
  assert.equal(overwritten.nextSettings.concurrency, 9)
  assert.equal(overwritten.stats.overwrittenProviders, true)
})

test('applyPromptPresetsMigration merges skipping duplicates and ensures defaults on overwrite', () => {
  const current = [
    { name: '默认图生图', mode: 'edit', systemPrompt: '', userPrompt: 'old default', locked: false },
    { name: '风景', mode: 'generate', systemPrompt: '', userPrompt: 'mountain', locked: false },
  ]
  const incoming = [
    { name: '风景', mode: 'generate', systemPrompt: '', userPrompt: 'duplicate ignored', locked: false },
    { name: '海报', mode: 'generate', systemPrompt: '', userPrompt: 'poster', locked: true },
  ]

  const merged = applyPromptPresetsMigration(current, incoming, 'merge')
  assert.equal(merged.added, 1)
  assert.equal(merged.skipped, 1)
  assert.equal(merged.nextPresets.length, 3)
  assert.equal(merged.nextPresets.find(p => p.name === '风景').userPrompt, 'mountain')
  assert.equal(merged.nextPresets.find(p => p.name === '海报').locked, true)

  const overwritten = applyPromptPresetsMigration(current, [
    { name: '仅图生图自定义', mode: 'edit', systemPrompt: '', userPrompt: 'custom', locked: false },
  ], 'overwrite')
  assert.ok(overwritten.nextPresets.some(p => p.mode === 'edit' && p.name === '仅图生图自定义'))
  assert.ok(overwritten.nextPresets.some(p => p.mode === 'generate' && p.name === '默认文生图'))
})

test('applyPreferencesMigration normalizes incoming preferences', () => {
  const current = {
    darkMode: false,
    mode: 'edit',
    modeOrder: 'edit-first',
    uploadMaxEdge: 0,
    downloadOptions: { format: 'original', quality: 0.92, namePrefix: '' },
    apiAdvancedOpen: false,
  }
  const next = applyPreferencesMigration(current, {
    darkMode: true,
    mode: 'invalid',
    modeOrder: 'generate-first',
    uploadMaxEdge: 1600,
    downloadOptions: { format: 'image/jpeg', quality: 0.8, namePrefix: 'out_' },
    apiAdvancedOpen: true,
  })
  assert.equal(next.darkMode, true)
  assert.equal(next.mode, 'edit')
  assert.equal(next.modeOrder, 'generate-first')
  assert.equal(next.uploadMaxEdge, 1600)
  assert.equal(next.downloadOptions.format, 'image/jpeg')
  assert.equal(next.downloadOptions.quality, 0.8)
  assert.equal(next.downloadOptions.namePrefix, 'out_')
  assert.equal(next.apiAdvancedOpen, true)
})

test('exports and imports retryRules inside apiParams section', () => {
  const settings = createDefaultApiSettings()
  settings.retryRules = {
    rateLimit: true,
    gateway: true,
    server500: false,
    networkTimeout: true,
    noImage: true,
    badRequest400: true,
    other: false,
  }
  const bundle = buildMigrationBundle({ apiSettings: settings }, {
    sections: { apiProviders: false, apiParams: true, prompts: false, preferences: false },
  })
  assert.deepEqual(bundle.sections.apiParams.retryRules, settings.retryRules)

  const current = createDefaultApiSettings()
  const applied = applyApiSettingsMigration(
    current,
    bundle.sections,
    { apiProviders: false, apiParams: true },
    'merge'
  )
  assert.equal(applied.nextSettings.retryRules.server500, false)
  assert.equal(applied.nextSettings.retryRules.badRequest400, true)
  assert.equal(applied.nextSettings.retryRules.noImage, true)
})
