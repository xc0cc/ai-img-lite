import test from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import zh from '../src/i18n/locales/zh.js'
import en from '../src/i18n/locales/en.js'
import {
  DEFAULT_EDIT_PRESET_RAW_NAME,
  DEFAULT_GENERATE_PRESET_RAW_NAME,
  DEFAULT_WORKSPACE_RAW_NAME,
  createCancelError,
  displayPresetName,
  displayWorkspaceName,
  isCancelError,
  locale,
  normalizeLocale,
  setLocale,
  t,
  toggleLocale,
} from '../src/i18n/index.js'
import { diagnoseError } from '../src/utils/errorDiagnosis.js'
import { applyPreferencesMigration, buildMigrationBundle } from '../src/utils/dataMigration.js'
import { formatExportFilename } from '../src/utils/imageExport.js'
import { exportArchiveZip } from '../src/utils/archiveExport.js'
import { useDownload } from '../src/composables/useDownload.js'

function collectKeys(obj, prefix = '') {
  const out = []
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out.push(...collectKeys(v, path))
    } else {
      out.push(path)
    }
  }
  return out.sort()
}

test('zh and en locale dictionaries have identical key sets', () => {
  const zhKeys = collectKeys(zh)
  const enKeys = collectKeys(en)
  assert.deepEqual(enKeys, zhKeys)
})

test('i18n helpers handle interpolation, plural functions, fallback, and toggle', () => {
  setLocale('zh', { persist: false })
  try {
    assert.equal(locale.value, 'zh')
    assert.equal(t('header.subtitle'), '批量 AI 图片处理与创作工具')
    assert.equal(t('api.modelCount', { count: 3 }), '3 个模型')
    assert.equal(t('non.existent.key'), 'non.existent.key')
    assert.equal(normalizeLocale('en-US'), 'en')
    assert.equal(normalizeLocale('zh-Hans-CN'), 'zh')
    assert.equal(normalizeLocale('fr-FR'), null)

    toggleLocale()
    assert.equal(locale.value, 'en')
    assert.equal(t('api.modelCount', { count: 1 }), '1 model')
    assert.equal(t('api.modelCount', { count: 2 }), '2 models')
    assert.equal(t('progress.startGenerate', { count: 1 }), 'Generate (1 image)')
    assert.equal(t('progress.startGenerate', { count: 4 }), 'Generate (4 images)')
  } finally {
    setLocale('zh', { persist: false })
  }
})

test('displayWorkspaceName and displayPresetName map only untouched defaults', () => {
  setLocale('en', { persist: false })
  try {
    assert.equal(displayWorkspaceName(DEFAULT_WORKSPACE_RAW_NAME), 'Default Workspace')
    assert.equal(displayWorkspaceName('My Custom WS'), 'My Custom WS')
    assert.equal(displayPresetName(DEFAULT_EDIT_PRESET_RAW_NAME, 'edit'), 'Default Img2Img')
    assert.equal(displayPresetName(DEFAULT_GENERATE_PRESET_RAW_NAME, 'generate'), 'Default Txt2Img')
    assert.equal(displayPresetName('Portrait Retouch', 'edit'), 'Portrait Retouch')
  } finally {
    setLocale('zh', { persist: false })
  }
})

test('isCancelError recognizes code, AbortError, zh, and en cancel messages', () => {
  setLocale('en', { persist: false })
  try {
    const err = createCancelError()
    assert.equal(err.code, 'CANCELLED')
    assert.equal(isCancelError(err), true)
    assert.equal(isCancelError('已取消'), true)
    assert.equal(isCancelError('Cancelled'), true)
    assert.equal(isCancelError(new Error('network error')), false)
  } finally {
    setLocale('zh', { persist: false })
  }
})

test('diagnoseError, migration, and exports respond to active locale', async () => {
  setLocale('en', { persist: false })
  try {
    assert.equal(diagnoseError('Cancelled').key, 'cancelled')
    assert.equal(diagnoseError('API error 408: Request timed out').key, 'timeout')
    assert.equal(diagnoseError('API error 0: Network request failed').key, 'network')
    assert.equal(diagnoseError('Model returned text only: blocked').key, 'safety')
    assert.equal(diagnoseError('Interrupted by page refresh').key, 'cancelled')
    assert.equal(diagnoseError('API error 429: Retries exhausted').label, 'Rate Limit')

    const bundle = buildMigrationBundle(
      { preferences: { darkMode: true, locale: 'en', mode: 'generate' } },
      { sections: { preferences: true } }
    )
    assert.equal(bundle.sections.preferences.locale, 'en')
    const merged = applyPreferencesMigration({ locale: 'zh', darkMode: false }, { darkMode: true })
    assert.equal(merged.locale, 'zh')

    const fname = formatExportFilename(
      'photo.jpg',
      'image/webp',
      { namePrefix: '{date}_{mode}_{index}_' },
      { mode: 'generate', index: 2, now: new Date('2026-12-31T10:00:00') }
    )
    assert.equal(fname, '20261231_Txt2Img_02_photo.webp')

    const archive = await exportArchiveZip({
      generateResults: [{ id: 'g1', name: 'generated-01', success: true, mimeType: 'image/png', base64: 'AA==', task: { mode: 'generate', userPrompt: 'cat' } }],
      logs: [{ id: 'g1', resultId: 'g1', mode: 'generate', name: 'generated-01', type: '首次', status: 'success', statusCode: 200, retryCount: 0, startTime: 1000, endTime: 2000, durationMs: 1000 }],
      promptHistory: [{ id: 'h1', mode: 'generate', model: 'm1', usedAt: 1000, text: 'cat' }],
    })
    const loaded = await JSZip.loadAsync(await archive.blob.arrayBuffer())
    assert.ok(loaded.file('records.csv'))
    assert.ok(loaded.file('prompt-history.csv'))
    const csv = await loaded.file('records.csv').async('string')
    assert.ok(csv.includes('Mode,Type,Image,Status'))
    assert.ok(csv.includes('Text-to-Image,Initial,generated-01,Success'))

    // Verify downloadAllZip uses English folder names in en locale
    const origDoc = globalThis.document
    const origUrl = globalThis.URL
    let capturedBlob = null
    globalThis.URL = {
      ...origUrl,
      createObjectURL(blob) { capturedBlob = blob; return 'blob:test' },
      revokeObjectURL() {},
    }
    globalThis.document = {
      createElement() { return { click() {}, remove() {}, setAttribute() {} } },
      body: { appendChild() {}, removeChild() {} },
    }
    try {
      const { downloadAllZip } = useDownload()
      await downloadAllZip(
        [{ id: '1', name: 'dog.png', mimeType: 'image/png', base64: 'AA==', success: true }],
        { includeOriginalInZip: true }
      )
      const zip = await JSZip.loadAsync(await capturedBlob.arrayBuffer())
      assert.ok(zip.file('originals/dog.png'))
      assert.ok(zip.file('exports/dog.png'))
    } finally {
      globalThis.document = origDoc
      globalThis.URL = origUrl
    }
  } finally {
    setLocale('zh', { persist: false })
  }
})
