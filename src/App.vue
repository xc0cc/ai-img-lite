<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import ApiSettings from './components/ApiSettings.vue'
import PromptSettings from './components/PromptSettings.vue'
import ImageUploader from './components/ImageUploader.vue'
import ImageGallery from './components/ImageGallery.vue'
import ImageParamBar from './components/ImageParamBar.vue'
import LocalCacheControl from './components/LocalCacheControl.vue'
import WorkspaceSwitcher from './components/WorkspaceSwitcher.vue'
import BatchProgress from './components/BatchProgress.vue'
import ResultViewer from './components/ResultViewer.vue'
import RequestLog from './components/RequestLog.vue'
import FeedbackHost from './components/FeedbackHost.vue'
import brandLogoUrl from './assets/logo.png?inline'
import { displayWorkspaceName, locale, setLocale, t, toggleLocale } from './i18n/index.js'
import { useApiSettings } from './composables/useApiSettings.js'
import { confirmDialog, dismissToast, notify, promptDialog } from './composables/useFeedback.js'
import { useImageProcessing } from './composables/useImageProcessing.js'
import { resolveImageRequestOptions } from './utils/api.js'
import { exportArchiveZip } from './utils/archiveExport.js'
import {
  applyApiSettingsMigration,
  applyPreferencesMigration,
  applyPromptPresetsMigration,
  buildMigrationBundle,
} from './utils/dataMigration.js'
import { base64ToBlob, buildDownloadFilename, createInputImageFromBlob, downloadBlob, getExtFromMime, prepareUploadImagesBatch } from './utils/image.js'
import {
  DEFAULT_WORKSPACE_ID,
  WORKSPACES_STORAGE_KEY,
  checkLocalCacheAvailable,
  clearAllCacheEntries,
  collectReferencedBlobKeys,
  deleteWorkspaceCacheData,
  deserializeImages,
  deserializeResults,
  estimateSnapshotBytes,
  getLocalCacheStats,
  isLocalCacheEnabled,
  loadCacheBlobsByKeys,
  loadWorkspaceCacheEntries,
  loadWorkspacesState,
  mergeInterruptedRun,
  pruneWorkspaceUnusedBlobs,
  recoverInterruptedLogs,
  saveCacheEntries,
  saveCacheEntry,
  saveWorkspacesState,
  serializeImagesAsBlobRefs,
  serializeResultsAsBlobRefs,
  setLocalCacheEnabled,
  workspaceEntryKey,
  workspaceBlobPrefix,
} from './utils/localCache.js'

const { settings, reset: resetApi, flush: flushApiSettings } = useApiSettings()
const { processing, progress, logs, processAll, retryTask, retryTasks, cancel, clearLogs, restoreLogs } = useImageProcessing()

function safeGetStorage(key) {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null
  } catch {
    return null
  }
}

function safeSetStorage(key, value) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value)
  } catch { /* ignore */ }
}

const darkMode = ref(safeGetStorage('darkMode') === '1')
const MAX_EDGE_KEY = 'image-processor-upload-max-edge'
const uploadMaxEdge = ref(Number(safeGetStorage(MAX_EDGE_KEY)) || 0)

function updateUploadMaxEdge(value) {
  uploadMaxEdge.value = Number(value) || 0
  safeSetStorage(MAX_EDGE_KEY, String(uploadMaxEdge.value))
}

function applyDarkModeState(nextDark) {
  darkMode.value = nextDark
  safeSetStorage('darkMode', nextDark ? '1' : '0')
  document.documentElement.classList.toggle('dark', nextDark)
}

function toggleDarkMode() {
  const nextDark = !darkMode.value
  const root = document.documentElement
  const prefersReduced = typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  if (typeof document.startViewTransition === 'function' && !prefersReduced) {
    root.classList.add('theme-switching')
    const transition = document.startViewTransition(() => {
      applyDarkModeState(nextDark)
    })
    transition.finished.finally(() => {
      root.classList.remove('theme-switching')
    })
    return
  }

  root.classList.add('theme-switching')
  applyDarkModeState(nextDark)
  void root.offsetHeight
  requestAnimationFrame(() => {
    root.classList.remove('theme-switching')
  })
}

watchEffect(() => {
  document.documentElement.classList.toggle('dark', darkMode.value)
}, { flush: 'sync' })

const promptRef = ref(null)
const apiSettingsRef = ref(null)
const resultViewerRef = ref(null)

const migrationSummary = computed(() => {
  const providers = Array.isArray(settings.value.providers) ? settings.value.providers : []
  const modelCount = providers.reduce((sum, p) => sum + (Array.isArray(p.models) ? p.models.length : 0), 0)
  const promptCount = promptRef.value?.getAllPresets?.().length || 0
  return {
    providerCount: providers.length,
    modelCount,
    promptCount,
  }
})

function buildMigrationExportJson({ sections, includeApiKey }) {
  const bundle = buildMigrationBundle(
    {
      apiSettings: settings.value,
      promptPresets: promptRef.value?.getAllPresets?.() || [],
      preferences: {
        darkMode: darkMode.value,
        locale: locale.value,
        mode: mode.value,
        modeOrder: modeOrder.value[0] === 'generate' ? 'generate-first' : 'edit-first',
        uploadMaxEdge: uploadMaxEdge.value,
        downloadOptions: resultViewerRef.value?.getDownloadOptions?.() || {},
        apiAdvancedOpen: apiSettingsRef.value?.getAdvancedOpen?.() || false,
      },
    },
    { sections, includeApiKey }
  )
  return JSON.stringify(bundle, null, 2)
}

function handleApplyImportMigration({ bundle, selectedSections, mode: importMode }) {
  const sections = bundle?.sections || {}
  const summaryParts = []

  if (selectedSections.apiProviders || selectedSections.apiParams) {
    const { nextSettings, stats } = applyApiSettingsMigration(
      settings.value,
      sections,
      selectedSections,
      importMode
    )
    settings.value = nextSettings
    flushApiSettings()
    if (selectedSections.apiProviders) {
      if (stats.overwrittenProviders) {
        summaryParts.push(t('migration.doneOverwroteProviders', { count: nextSettings.providers.length }))
      } else {
        summaryParts.push(t('migration.doneAddedProviders', { providers: stats.addedProviders, models: stats.addedModels }))
      }
    }
    if (selectedSections.apiParams && stats.updatedParams) {
      summaryParts.push(t('migration.doneUpdatedParams'))
    }
  }

  if (selectedSections.prompts && Array.isArray(sections.prompts) && promptRef.value) {
    const currentPresets = promptRef.value.getAllPresets()
    const { nextPresets, added, skipped } = applyPromptPresetsMigration(
      currentPresets,
      sections.prompts,
      importMode
    )
    promptRef.value.replacePresets(nextPresets)
    if (importMode === 'overwrite') {
      summaryParts.push(t('migration.doneOverwrotePrompts', { count: nextPresets.length }))
    } else {
      summaryParts.push(
        skipped
          ? t('migration.doneAddedPromptsWithSkip', { added, skipped })
          : t('migration.doneAddedPrompts', { added })
      )
    }
  }

  if (selectedSections.preferences && sections.preferences) {
    const currentPrefs = {
      darkMode: darkMode.value,
      locale: locale.value,
      mode: mode.value,
      modeOrder: modeOrder.value[0] === 'generate' ? 'generate-first' : 'edit-first',
      uploadMaxEdge: uploadMaxEdge.value,
      downloadOptions: resultViewerRef.value?.getDownloadOptions?.() || {},
      apiAdvancedOpen: apiSettingsRef.value?.getAdvancedOpen?.() || false,
    }
    const nextPrefs = applyPreferencesMigration(currentPrefs, sections.preferences)
    darkMode.value = nextPrefs.darkMode
    safeSetStorage('darkMode', nextPrefs.darkMode ? '1' : '0')
    if (nextPrefs.locale === 'zh' || nextPrefs.locale === 'en') {
      setLocale(nextPrefs.locale)
    }
    modeOrder.value = nextPrefs.modeOrder === 'generate-first' ? ['generate', 'edit'] : ['edit', 'generate']
    safeSetStorage(MODE_ORDER_KEY, nextPrefs.modeOrder)
    if (!processing.value) {
      mode.value = nextPrefs.mode
      safeSetStorage('image-processor-mode', nextPrefs.mode)
    }
    updateUploadMaxEdge(nextPrefs.uploadMaxEdge)
    resultViewerRef.value?.setDownloadOptions?.(nextPrefs.downloadOptions)
    apiSettingsRef.value?.setAdvancedOpen?.(nextPrefs.apiAdvancedOpen)
    summaryParts.push(t('migration.doneAppliedPrefs'))
  }

  const joiner = locale.value === 'en' ? '; ' : '；'
  notify.success(summaryParts.length ? t('migration.donePrefix', { summary: summaryParts.join(joiner) }) : t('migration.doneFallback'))
  return true
}
const MODE_ORDER_KEY = 'image-processor-mode-order'
const storedModeOrder = safeGetStorage(MODE_ORDER_KEY)
const modeOrder = ref(storedModeOrder === 'generate-first' ? ['generate', 'edit'] : ['edit', 'generate'])
const storedMode = safeGetStorage('image-processor-mode')
const mode = ref(
  storedMode === 'generate' || storedMode === 'edit'
    ? storedMode
    : modeOrder.value[0]
)
watch(mode, (nextMode) => {
  safeSetStorage('image-processor-mode', nextMode)
})
const MODE_HOLD_DELAY_MS = 150
const MODE_HOLD_CHARGE_MS = 550
const holdingMode = ref(null)
let modeHoldDelayTimer = null
let modeHoldTimer = null
let suppressModeClick = false
let suppressResetTimer = null

function startModeHold(item, event) {
  if (processing.value) return
  if (event && event.button !== 0) return
  cancelModeHold()
  modeHoldDelayTimer = setTimeout(() => {
    modeHoldDelayTimer = null
    holdingMode.value = item
    modeHoldTimer = setTimeout(() => {
      modeHoldTimer = null
      holdingMode.value = null
      suppressModeClick = true
      modeOrder.value = [modeOrder.value[1], modeOrder.value[0]]
      safeSetStorage(MODE_ORDER_KEY, modeOrder.value[0] === 'generate' ? 'generate-first' : 'edit-first')
      const firstLabel = modeOrder.value[0] === 'generate' ? t('common.modeGenerate') : t('common.modeEdit')
      notify.info(t('header.modeSwapped', { mode: firstLabel }))
    }, MODE_HOLD_CHARGE_MS)
  }, MODE_HOLD_DELAY_MS)
}

function cancelModeHold() {
  if (modeHoldDelayTimer) {
    clearTimeout(modeHoldDelayTimer)
    modeHoldDelayTimer = null
  }
  if (modeHoldTimer) {
    clearTimeout(modeHoldTimer)
    modeHoldTimer = null
  }
  holdingMode.value = null
  if (suppressModeClick) {
    clearTimeout(suppressResetTimer)
    suppressResetTimer = setTimeout(() => {
      suppressResetTimer = null
      suppressModeClick = false
    }, 0)
  }
}

function onModeClick(nextMode) {
  if (suppressModeClick) {
    suppressModeClick = false
    if (suppressResetTimer) {
      clearTimeout(suppressResetTimer)
      suppressResetTimer = null
    }
    return
  }
  switchMode(nextMode)
}
const images = ref([])
const resultsByMode = ref({
  edit: [],
  generate: [],
})
const currentResults = computed(() => resultsByMode.value[mode.value])
const cacheEnabled = ref(isLocalCacheEnabled())
const cacheHydrating = ref(cacheEnabled.value)
let cacheHydrateGuardTimer = null

function finishCacheHydration() {
  if (cacheHydrateGuardTimer) {
    clearTimeout(cacheHydrateGuardTimer)
    cacheHydrateGuardTimer = null
  }
  cacheHydrating.value = false
}
const promptHistory = ref([])
const exportingArchive = ref(false)
const cacheStats = ref({
  totalBytes: 0,
  inputCount: 0,
  resultCount: 0,
  logCount: 0,
  historyCount: 0,
})
const hasAnyWorkspaceData = computed(() =>
  images.value.length > 0
  || resultsByMode.value.edit.length > 0
  || resultsByMode.value.generate.length > 0
  || logs.length > 0
  || promptHistory.value.length > 0
)
const managedBlobUrls = new Set()
const dirtyCacheKeys = new Set()
const savedBlobKeys = new Set()
let cachePersistTimer = null
let restoringCache = false
let quotaWarned = false
let needsBlobPrune = false

const initialWorkspaces = loadWorkspacesState()
const workspaces = ref(initialWorkspaces.workspaces)
const activeWorkspaceId = ref(initialWorkspaces.activeWorkspaceId)
const workspaceSwitching = ref(false)
const otherWorkspacesStats = ref({
  totalBytes: 0,
  inputCount: 0,
  resultCount: 0,
  logCount: 0,
  historyCount: 0,
})

function emptyCacheStats() {
  return {
    totalBytes: 0,
    inputCount: 0,
    resultCount: 0,
    logCount: 0,
    historyCount: 0,
  }
}

async function refreshOtherWorkspacesStats() {
  otherWorkspacesStats.value = await getLocalCacheStats({ excludeWorkspaceId: activeWorkspaceId.value })
}

function refreshLiveCacheStats() {
  const inputs = images.value
  const resultsEdit = resultsByMode.value.edit
  const resultsGenerate = resultsByMode.value.generate
  const liveBytes = estimateSnapshotBytes({
    inputs,
    resultsEdit,
    resultsGenerate,
    logs,
    promptHistory: promptHistory.value,
  })
  const other = otherWorkspacesStats.value
  cacheStats.value = {
    totalBytes: liveBytes + (other.totalBytes || 0),
    inputCount: inputs.length + (other.inputCount || 0),
    resultCount: resultsEdit.length + resultsGenerate.length + (other.resultCount || 0),
    logCount: logs.length + (other.logCount || 0),
    historyCount: promptHistory.value.length + (other.historyCount || 0),
  }
}

function collectNewBlobsMap(blobEntries) {
  const blobsToWrite = {}
  for (const entry of blobEntries) {
    if (!entry?.key || savedBlobKeys.has(entry.key) || blobsToWrite[entry.key]) continue
    let blob = entry.blob
    if (!blob && entry.base64) {
      try {
        blob = base64ToBlob(entry.base64, entry.mimeType || 'image/png')
      } catch {
        blob = null
      }
    }
    if (blob) {
      blobsToWrite[entry.key] = { blob, mimeType: entry.mimeType || blob.type || 'image/png' }
    }
  }
  return blobsToWrite
}

function buildCachePayloadForKeys(keys, wsId = activeWorkspaceId.value) {
  const snapshots = {}
  const blobsToWrite = {}
  const inputIdSet = new Set(images.value.map(img => img.id))
  const wsOpts = { workspaceId: wsId }

  for (const key of keys) {
    const storageKey = workspaceEntryKey(wsId, key)
    if (key === 'inputs') {
      const { records, blobEntries } = serializeImagesAsBlobRefs(images.value, wsOpts)
      snapshots[storageKey] = records
      Object.assign(blobsToWrite, collectNewBlobsMap(blobEntries))
    } else if (key === 'results-edit') {
      const { records, blobEntries } = serializeResultsAsBlobRefs(resultsByMode.value.edit, inputIdSet, wsOpts)
      snapshots[storageKey] = records
      Object.assign(blobsToWrite, collectNewBlobsMap(blobEntries))
    } else if (key === 'results-generate') {
      const { records, blobEntries } = serializeResultsAsBlobRefs(resultsByMode.value.generate, inputIdSet, wsOpts)
      snapshots[storageKey] = records
      Object.assign(blobsToWrite, collectNewBlobsMap(blobEntries))
    } else if (key === 'logs') {
      snapshots[storageKey] = logs.map(l => ({ ...l }))
    } else if (key === 'prompt-history') {
      snapshots[storageKey] = promptHistory.value.map(h => ({ ...h }))
    } else if (key === 'prompt-drafts') {
      const drafts = promptRef.value?.getDrafts?.()
      if (drafts) snapshots[storageKey] = drafts
    }
  }
  return { snapshots, blobsToWrite }
}

function reportCacheWriteFailure(res) {
  if (!res || res.ok) return
  if (res.isQuotaExceeded) {
    if (!quotaWarned) {
      quotaWarned = true
      notify.error(t('cache.quotaFull'))
    }
  } else if (!quotaWarned) {
    quotaWarned = true
    notify.warning(t('cache.writeFailed', { error: res.error || t('cache.writeBlockedDefault') }))
  }
}

async function pruneStaleCacheBlobs(wsId = activeWorkspaceId.value) {
  const inputIdSet = new Set(images.value.map(img => img.id))
  const wsOpts = { workspaceId: wsId }
  const { entries: wsEntries } = await loadWorkspaceCacheEntries(wsId, {
    fallbackLegacy: wsId === DEFAULT_WORKSPACE_ID,
  })
  const activeKeys = collectReferencedBlobKeys({
    inputs: serializeImagesAsBlobRefs(images.value, wsOpts).records,
    'results-edit': serializeResultsAsBlobRefs(resultsByMode.value.edit, inputIdSet, wsOpts).records,
    'results-generate': serializeResultsAsBlobRefs(resultsByMode.value.generate, inputIdSet, wsOpts).records,
    ...(wsEntries['active-run'] ? { 'active-run': wsEntries['active-run'] } : {}),
  }, wsOpts)
  for (const key of collectReferencedBlobKeys(wsEntries, wsOpts)) {
    activeKeys.add(key)
  }
  const prefix = workspaceBlobPrefix(wsId)
  for (const heldList of undoHeldItems.values()) {
    for (const item of heldList) {
      if (!item?.id) continue
      activeKeys.add(`${prefix}input:${item.id}`)
      activeKeys.add(`${prefix}result:${item.id}`)
      if (item.maskBlob) activeKeys.add(`${prefix}mask:${item.id}`)
      if (item.blobKey) activeKeys.add(item.blobKey)
      if (item.maskBlobKey) activeKeys.add(item.maskBlobKey)
    }
  }
  await pruneWorkspaceUnusedBlobs(wsId, activeKeys, { includeLegacy: wsId === DEFAULT_WORKSPACE_ID })
  for (const key of Array.from(savedBlobKeys)) {
    if (!activeKeys.has(key)) savedBlobKeys.delete(key)
  }
}

async function flushDirtyCache() {
  if (!cacheEnabled.value || restoringCache) return { ok: true }
  if (cacheHydrateGuardTimer) {
    clearTimeout(cacheHydrateGuardTimer)
    cacheHydrateGuardTimer = null
  }
  if (cachePersistTimer) {
    clearTimeout(cachePersistTimer)
    cachePersistTimer = null
  }
  if (!dirtyCacheKeys.size && !needsBlobPrune) return { ok: true }
  const wsId = activeWorkspaceId.value
  const keys = Array.from(dirtyCacheKeys)
  dirtyCacheKeys.clear()
  const shouldPrune = needsBlobPrune
  needsBlobPrune = false
  const { snapshots, blobsToWrite } = buildCachePayloadForKeys(keys, wsId)
  const res = await saveCacheEntries(snapshots, blobsToWrite)
  if (res.ok) {
    for (const blobKey of Object.keys(blobsToWrite)) savedBlobKeys.add(blobKey)
    if (shouldPrune) await pruneStaleCacheBlobs(wsId)
  } else {
    reportCacheWriteFailure(res)
  }
  if (cacheEnabled.value) refreshLiveCacheStats()
  return res
}

async function persistAllToCache() {
  if (!cacheEnabled.value || restoringCache) return { ok: true }
  if (cacheHydrateGuardTimer) {
    clearTimeout(cacheHydrateGuardTimer)
    cacheHydrateGuardTimer = null
  }
  if (cachePersistTimer) {
    clearTimeout(cachePersistTimer)
    cachePersistTimer = null
  }
  dirtyCacheKeys.clear()
  needsBlobPrune = false
  const wsId = activeWorkspaceId.value
  const { snapshots, blobsToWrite } = buildCachePayloadForKeys([
    'inputs', 'results-edit', 'results-generate', 'logs', 'prompt-history', 'prompt-drafts',
  ], wsId)
  const res = await saveCacheEntries(snapshots, blobsToWrite)
  if (res.ok) {
    for (const blobKey of Object.keys(blobsToWrite)) savedBlobKeys.add(blobKey)
    await pruneStaleCacheBlobs(wsId)
  } else {
    reportCacheWriteFailure(res)
  }
  if (cacheEnabled.value) refreshLiveCacheStats()
  return res
}

function markCacheDirty(...keys) {
  if (restoringCache || !cacheEnabled.value) return
  for (const key of keys) dirtyCacheKeys.add(key)
  refreshLiveCacheStats()
  clearTimeout(cachePersistTimer)
  cachePersistTimer = setTimeout(() => {
    cachePersistTimer = null
    flushDirtyCache()
  }, 150)
}

function recordPromptHistory(runMode, text, modelName) {
  const clean = String(text || '').trim()
  if (!clean) return
  const next = promptHistory.value.filter(entry => !(entry.mode === runMode && entry.text === clean))
  next.unshift({
    id: `ph-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    mode: runMode,
    text: clean,
    model: modelName || '',
    usedAt: Date.now(),
  })
  promptHistory.value = next.slice(0, 30)
  markCacheDirty('prompt-history')
}

function handleClearPromptHistory(targetMode) {
  if (targetMode === 'edit' || targetMode === 'generate') {
    promptHistory.value = promptHistory.value.filter(entry => entry.mode !== targetMode)
  } else {
    promptHistory.value = []
  }
  markCacheDirty('prompt-history')
}

function handlePromptDraftChange() {
  markCacheDirty('prompt-drafts')
}

function handleClearLogs() {
  if (processing.value) return
  clearLogs()
  if (cacheEnabled.value) {
    dirtyCacheKeys.delete('logs')
    saveCacheEntry(workspaceEntryKey(activeWorkspaceId.value, 'logs'), []).then(reportCacheWriteFailure)
    refreshLiveCacheStats()
  }
}

async function toggleLocalCache() {
  const next = !cacheEnabled.value
  if (next) {
    const avail = await checkLocalCacheAvailable()
    if (!avail.ok) {
      notify.error(avail.error || t('cache.browserDenied'))
      return
    }
    quotaWarned = false
    cacheEnabled.value = true
    setLocalCacheEnabled(true)
    await refreshOtherWorkspacesStats()
    const res = await persistAllToCache()
    if (res.ok) {
      notify.success(t('cache.enabled'))
    }
  } else {
    cacheEnabled.value = false
    setLocalCacheEnabled(false)
    if (cacheHydrateGuardTimer) {
      clearTimeout(cacheHydrateGuardTimer)
      cacheHydrateGuardTimer = null
    }
    if (cachePersistTimer) {
      clearTimeout(cachePersistTimer)
      cachePersistTimer = null
    }
    dirtyCacheKeys.clear()
    cacheStats.value = await getLocalCacheStats()
    notify.info(t('cache.disabled'))
  }
}

async function resetWorkspaceAndCache() {
  if (cacheHydrateGuardTimer) {
    clearTimeout(cacheHydrateGuardTimer)
    cacheHydrateGuardTimer = null
  }
  if (cachePersistTimer) {
    clearTimeout(cachePersistTimer)
    cachePersistTimer = null
  }
  dismissAllPendingUndos()
  dirtyCacheKeys.clear()
  savedBlobKeys.clear()
  needsBlobPrune = false
  quotaWarned = false
  await clearAllCacheEntries()
  images.value = []
  resultsByMode.value = { edit: [], generate: [] }
  clearLogs()
  promptHistory.value = []
  promptRef.value?.applyDrafts?.(null)
  gcBlobUrls()
  otherWorkspacesStats.value = emptyCacheStats()
  cacheStats.value = emptyCacheStats()
}

async function handleExportArchive() {
  if (exportingArchive.value) return
  exportingArchive.value = true
  try {
    const archive = await exportArchiveZip({
      images: images.value,
      editResults: resultsByMode.value.edit,
      generateResults: resultsByMode.value.generate,
      logs,
      promptHistory: promptHistory.value,
    })
    downloadBlob(archive.blob, archive.filename)
    notify.success(t('cache.archiveExported', { count: archive.fileCount }))
  } catch (e) {
    notify.warning(e?.message || t('cache.archiveExportFailed'))
  } finally {
    exportingArchive.value = false
  }
}

async function handleExportAndClearCache() {
  if (processing.value || exportingArchive.value) return
  const multiWsNote = workspaces.value.length > 1
    ? t('cache.exportAndClearMsgMulti')
    : t('cache.exportAndClearMsgSingle')
  const ok = await confirmDialog({
    title: t('cache.exportAndClearTitle'),
    message: multiWsNote,
    confirmText: t('cache.exportAndClearBtn'),
    danger: true,
  })
  if (!ok) return
  exportingArchive.value = true
  try {
    const archive = await exportArchiveZip({
      images: images.value,
      editResults: resultsByMode.value.edit,
      generateResults: resultsByMode.value.generate,
      logs,
      promptHistory: promptHistory.value,
    })
    downloadBlob(archive.blob, archive.filename)
    await resetWorkspaceAndCache()
    notify.success(t('cache.exportedAndCleared', { count: archive.fileCount }))
  } catch (e) {
    notify.warning(e?.message || t('cache.exportFailedNotCleared'))
  } finally {
    exportingArchive.value = false
  }
}

async function handleClearAllCache() {
  if (processing.value) return
  const multiWsNote = workspaces.value.length > 1
    ? t('cache.clearConfirmMsgMulti')
    : t('cache.clearConfirmMsgSingle')
  const ok = await confirmDialog({
    title: t('cache.clearConfirmTitle'),
    message: multiWsNote,
    confirmText: t('common.clear'),
    danger: true,
  })
  if (!ok) return
  await resetWorkspaceAndCache()
  notify.info(t('cache.clearedAll'))
}

async function hydrateWorkspaceFromCache(wsId, { isInitialLoad = false } = {}) {
  let shouldMigrateLegacy = false
  restoringCache = true
  try {
    const { entries, hasLegacyData } = await loadWorkspaceCacheEntries(wsId, {
      fallbackLegacy: wsId === DEFAULT_WORKSPACE_ID,
    })
    shouldMigrateLegacy = hasLegacyData
    const referencedKeys = collectReferencedBlobKeys(entries, { workspaceId: wsId })
    const defaultPrefix = workspaceBlobPrefix(DEFAULT_WORKSPACE_ID)
    const keysToLoad = new Set(referencedKeys)
    if (wsId === DEFAULT_WORKSPACE_ID) {
      for (const key of referencedKeys) {
        if (key.startsWith(defaultPrefix)) {
          keysToLoad.add(key.slice(defaultPrefix.length))
        } else if (!key.startsWith('ws:')) {
          keysToLoad.add(`${defaultPrefix}${key}`)
        }
      }
    }
    const blobMap = await loadCacheBlobsByKeys(keysToLoad)
    const lookupBlob = (key) => {
      if (!key) return null
      const direct = blobMap.get(key)
      if (direct) return direct
      if (wsId === DEFAULT_WORKSPACE_ID) {
        if (key.startsWith(defaultPrefix)) {
          return blobMap.get(key.slice(defaultPrefix.length)) || null
        }
        if (!key.startsWith('ws:')) {
          return blobMap.get(`${defaultPrefix}${key}`) || null
        }
      }
      return null
    }

    savedBlobKeys.clear()
    for (const key of blobMap.keys()) savedBlobKeys.add(key)

    const hasCreateObjectURL = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
    const makePreviewFromBlob = (blob) => (hasCreateObjectURL && blob ? trackBlobUrl(URL.createObjectURL(blob)) : '')
    const makePreviewFromBase64 = (base64, mimeType) => {
      if (!hasCreateObjectURL || !base64) return ''
      return trackBlobUrl(URL.createObjectURL(base64ToBlob(base64, mimeType || 'image/png')))
    }

    // 还原原图：优先原生 Blob（DB v2），兼容旧版内嵌 base64（DB v1）
    const rawInputs = Array.isArray(entries.inputs) ? entries.inputs : []
    const hydratedInputsRaw = rawInputs.map((img) => {
      if (!img || !img.id) return null
        const storedBlob = lookupBlob(img.blobKey)
      if (storedBlob) {
        const mimeType = img.mimeType || storedBlob.type || 'image/png'
        const base64 = img.base64 || ''
        const previewUrl = makePreviewFromBlob(storedBlob) || (base64 ? `data:${mimeType};base64,${base64}` : '')
        const maskBlob = lookupBlob(img.maskBlobKey)
        return {
          ...img,
          blob: storedBlob,
          base64,
          mimeType,
          size: img.size || storedBlob.size,
          customPrompt: img.customPrompt || '',
          maskBlob,
          maskKeepRatio: img.maskKeepRatio !== false,
          previewUrl,
          dataUrl: previewUrl,
        }
      }
      return img
    })
    const restoredInputs = deserializeImages(hydratedInputsRaw.filter(Boolean), (b64, mime, blob) =>
      blob ? makePreviewFromBlob(blob) : makePreviewFromBase64(b64, mime)
    )
    const inputById = new Map(restoredInputs.map(i => [i.id, i]))

    const hydrateResultList = (rawList) => {
      const preHydrated = (Array.isArray(rawList) ? rawList : []).map((item) => {
        if (!item || !item.id) return null
        const next = { ...item }
        const resBlob = lookupBlob(next.blobKey)
        if (next.success && resBlob) {
          next.blob = resBlob
          next.mimeType = next.mimeType || resBlob.type || 'image/png'
          next.sizeBytes = next.sizeBytes || resBlob.size
          next.previewUrl = makePreviewFromBlob(resBlob)
          next.base64 = next.base64 || ''
        } else if (next.success && next.base64) {
          try {
            const blob = base64ToBlob(next.base64, next.mimeType || 'image/png')
            next.blob = blob
            next.sizeBytes = next.sizeBytes || blob.size
            next.previewUrl = makePreviewFromBlob(blob)
            if (next.previewUrl) next.base64 = ''
          } catch { /* ignore */ }
        }

        if (next.task?.mode === 'edit') {
          const taskCopy = { ...next.task }
          if (Array.isArray(taskCopy.referenceImages) && taskCopy.referenceImages.length) {
            taskCopy.referenceImages = taskCopy.referenceImages.map((ref) => {
              const linked = inputById.get(ref.id)
              if (linked) {
                return { ...ref, blob: linked.blob, base64: linked.base64, mimeType: linked.mimeType, previewUrl: linked.previewUrl }
              }
              const refBlob = lookupBlob(ref.blobKey)
              if (refBlob) {
                return {
                  ...ref,
                  blob: refBlob,
                  base64: ref.base64 || '',
                  mimeType: ref.mimeType || refBlob.type || 'image/png',
                  previewUrl: makePreviewFromBlob(refBlob),
                }
              }
              return ref
            })
            next.sourcePreviewUrl = taskCopy.referenceImages[0]?.previewUrl || ''
          } else {
            const linked = inputById.get(taskCopy.imageId || taskCopy.id)
            if (linked) {
              taskCopy.blob = linked.blob
              taskCopy.base64 = taskCopy.base64 || linked.base64
              taskCopy.mimeType = taskCopy.mimeType || linked.mimeType
              taskCopy.previewUrl = linked.previewUrl
              next.sourcePreviewUrl = linked.previewUrl
            } else {
              const taskBlob = lookupBlob(taskCopy.blobKey)
              if (taskBlob) {
                taskCopy.blob = taskBlob
                taskCopy.base64 = taskCopy.base64 || ''
                taskCopy.mimeType = taskCopy.mimeType || taskBlob.type || 'image/png'
                taskCopy.previewUrl = makePreviewFromBlob(taskBlob)
                next.sourcePreviewUrl = taskCopy.previewUrl
              } else if (taskCopy.base64) {
                next.sourcePreviewUrl = makePreviewFromBase64(taskCopy.base64, taskCopy.mimeType || 'image/png')
              }
            }
          }
          next.task = taskCopy
        }
        return next
      })
      return deserializeResults(preHydrated.filter(Boolean))
    }

    const restoredEdit = hydrateResultList(entries['results-edit'])
    const restoredGenerate = hydrateResultList(entries['results-generate'])
    const restoredLogs = recoverInterruptedLogs(entries.logs)
    const restoredHistory = Array.isArray(entries['prompt-history']) ? entries['prompt-history'] : []

    images.value = restoredInputs
    resultsByMode.value = {
      edit: restoredEdit,
      generate: restoredGenerate,
    }
    clearLogs()
    if (restoredLogs.length) restoreLogs(restoredLogs)
    promptHistory.value = restoredHistory
    promptRef.value?.applyDrafts?.(entries['prompt-drafts'] || null)

    let interruptedCount = 0
    if (entries['active-run']) {
      const merged = mergeInterruptedRun(entries['active-run'], resultsByMode.value, restoredInputs)
      interruptedCount = merged.addedCount
      await saveCacheEntry(workspaceEntryKey(wsId, 'active-run'), null)
      if (hasLegacyData) {
        await saveCacheEntry('active-run', null)
      }
    }

    await refreshOtherWorkspacesStats()
    refreshLiveCacheStats()

    if (isInitialLoad) {
      const hasRestored = restoredInputs.length || restoredEdit.length || restoredGenerate.length || restoredLogs.length
      if (interruptedCount > 0) {
        notify.warning(t('cache.restoredWithInterrupted', { count: interruptedCount }))
      } else if (hasRestored) {
        notify.info(t('cache.restored'))
      }
    } else if (interruptedCount > 0) {
      notify.warning(t('cache.workspaceInterrupted', { count: interruptedCount }))
    }
  } finally {
    restoringCache = false
  }
  if (shouldMigrateLegacy && cacheEnabled.value) {
    await persistAllToCache()
  }
}

async function restoreFromLocalCache() {
  try {
    if (!cacheEnabled.value) {
      otherWorkspacesStats.value = await getLocalCacheStats({ excludeWorkspaceId: activeWorkspaceId.value })
      cacheStats.value = await getLocalCacheStats()
      return
    }
    const avail = await checkLocalCacheAvailable()
    if (!avail.ok) {
      cacheEnabled.value = false
      setLocalCacheEnabled(false)
      notify.warning(avail.error || t('cache.autoDisabled'))
      return
    }
    await hydrateWorkspaceFromCache(activeWorkspaceId.value, { isInitialLoad: true })
  } finally {
    finishCacheHydration()
  }
}

function clearInMemoryWorkspace() {
  if (cachePersistTimer) {
    clearTimeout(cachePersistTimer)
    cachePersistTimer = null
  }
  const prevRestoring = restoringCache
  restoringCache = true
  try {
    dirtyCacheKeys.clear()
    savedBlobKeys.clear()
    needsBlobPrune = false
    images.value = []
    resultsByMode.value = { edit: [], generate: [] }
    clearLogs()
    promptHistory.value = []
    gcBlobUrls()
  } finally {
    restoringCache = prevRestoring
  }
}

async function switchWorkspace(nextId, { skipFlushCurrent = false, skipUnsavedConfirm = false } = {}) {
  if (processing.value || workspaceSwitching.value || nextId === activeWorkspaceId.value) return false
  if (!workspaces.value.some(ws => ws.id === nextId)) return false

  if (!skipUnsavedConfirm && !cacheEnabled.value && hasAnyWorkspaceData.value) {
    const ok = await confirmDialog({
      title: t('workspace.switchConfirmTitle'),
      message: t('workspace.switchConfirmMsg'),
      confirmText: t('workspace.switchConfirmBtn'),
      danger: true,
    })
    if (!ok) return false
  }

  workspaceSwitching.value = true
  try {
    dismissAllPendingUndos()
    if (!skipFlushCurrent && cacheEnabled.value) {
      dirtyCacheKeys.add('prompt-drafts')
      await flushDirtyCache()
    }
    clearInMemoryWorkspace()
    activeWorkspaceId.value = nextId
    saveWorkspacesState(workspaces.value, nextId)
    broadcastTabState()
    if (cacheEnabled.value) {
      await hydrateWorkspaceFromCache(nextId, { isInitialLoad: false })
    } else {
      promptRef.value?.applyDrafts?.(null)
      otherWorkspacesStats.value = await getLocalCacheStats({ excludeWorkspaceId: nextId })
      cacheStats.value = await getLocalCacheStats()
    }
    return true
  } finally {
    workspaceSwitching.value = false
  }
}

async function handleCreateWorkspace() {
  if (processing.value || workspaceSwitching.value) return
  if (!cacheEnabled.value && hasAnyWorkspaceData.value) {
    const ok = await confirmDialog({
      title: t('workspace.createConfirmTitle'),
      message: t('workspace.createConfirmMsg'),
      confirmText: t('workspace.createConfirmBtn'),
      danger: true,
    })
    if (!ok) return
  }
  const rawName = await promptDialog({
    title: t('workspace.createPromptTitle'),
    placeholder: t('workspace.createPromptPlaceholder'),
    confirmText: t('common.create'),
  })
  if (!rawName || !rawName.trim()) return
  const name = rawName.trim().slice(0, 24)
  if (workspaces.value.some(ws => ws.name === name)) {
    notify.warning(t('workspace.existsWarning'))
    return
  }
  const newWs = {
    id: `ws-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    createdAt: Date.now(),
  }
  workspaces.value = [...workspaces.value, newWs]
  saveWorkspacesState(workspaces.value, activeWorkspaceId.value)
  await switchWorkspace(newWs.id, { skipUnsavedConfirm: true })
  notify.success(t('workspace.created', { name }))
}

async function handleRenameWorkspace(wsId) {
  if (processing.value || workspaceSwitching.value) return
  const target = workspaces.value.find(ws => ws.id === wsId)
  if (!target) return
  const rawName = await promptDialog({
    title: t('workspace.renamePromptTitle'),
    defaultValue: displayWorkspaceName(target.name),
    placeholder: t('workspace.renamePromptPlaceholder'),
    confirmText: t('common.save'),
  })
  if (!rawName || !rawName.trim()) return
  const name = rawName.trim().slice(0, 24)
  if (name === target.name || name === displayWorkspaceName(target.name)) return
  if (workspaces.value.some(ws => ws.id !== wsId && ws.name === name)) {
    notify.warning(t('workspace.existsWarning'))
    return
  }
  target.name = name
  saveWorkspacesState(workspaces.value, activeWorkspaceId.value)
  notify.success(t('workspace.renamed', { name }))
}

async function handleDeleteWorkspace(wsId) {
  if (processing.value || workspaceSwitching.value || workspaces.value.length <= 1) return
  const target = workspaces.value.find(ws => ws.id === wsId)
  if (!target) return
  const displayName = displayWorkspaceName(target.name)
  const ok = await confirmDialog({
    title: t('workspace.deleteConfirmTitle'),
    message: t('workspace.deleteConfirmMsg', { name: displayName }),
    confirmText: t('common.delete'),
    danger: true,
  })
  if (!ok) return

  workspaceSwitching.value = true
  try {
    const isActive = wsId === activeWorkspaceId.value
    const includeLegacy = wsId === DEFAULT_WORKSPACE_ID
    if (isActive) {
      const fallback = workspaces.value.find(ws => ws.id !== wsId)
      dismissAllPendingUndos()
      clearInMemoryWorkspace()
      workspaces.value = workspaces.value.filter(ws => ws.id !== wsId)
      activeWorkspaceId.value = fallback.id
      saveWorkspacesState(workspaces.value, fallback.id)
      await deleteWorkspaceCacheData(wsId, { includeLegacy })
      if (cacheEnabled.value) {
        await hydrateWorkspaceFromCache(fallback.id, { isInitialLoad: false })
      } else {
        promptRef.value?.applyDrafts?.(null)
      }
    } else {
      workspaces.value = workspaces.value.filter(ws => ws.id !== wsId)
      saveWorkspacesState(workspaces.value, activeWorkspaceId.value)
      await deleteWorkspaceCacheData(wsId, { includeLegacy })
    }
    if (cacheEnabled.value) {
      await refreshOtherWorkspacesStats()
      refreshLiveCacheStats()
    } else {
      otherWorkspacesStats.value = await getLocalCacheStats({ excludeWorkspaceId: activeWorkspaceId.value })
      cacheStats.value = await getLocalCacheStats()
    }
    notify.info(t('workspace.deleted', { name: displayName }))
  } finally {
    workspaceSwitching.value = false
  }
}

watch(logs, () => {
  markCacheDirty('logs')
}, { deep: true })

function trackBlobUrl(url) {
  if (typeof url === 'string' && url.startsWith('blob:')) {
    managedBlobUrls.add(url)
  }
  return url
}

const undoHeldItems = new Map()
const activeUndoToastIds = new Set()
let undoSeq = 0

function dismissAllPendingUndos() {
  for (const toastId of Array.from(activeUndoToastIds)) {
    activeUndoToastIds.delete(toastId)
    dismissToast(toastId, { invokeDismiss: true })
  }
}

function registerUndoToast(message, heldItems, onRestore) {
  const token = ++undoSeq
  const items = Array.isArray(heldItems) ? heldItems.filter(Boolean) : []
  if (items.length) undoHeldItems.set(token, items)
  let toastId = null
  toastId = notify.undo(
    message,
    () => {
      if (toastId != null) activeUndoToastIds.delete(toastId)
      undoHeldItems.delete(token)
      onRestore()
    },
    {
      duration: 5500,
      onExpire: () => {
        if (toastId != null) activeUndoToastIds.delete(toastId)
        undoHeldItems.delete(token)
        gcBlobUrls()
        needsBlobPrune = true
        if (cacheEnabled.value && !workspaceSwitching.value) {
          flushDirtyCache()
        }
      },
    }
  )
  if (toastId != null) activeUndoToastIds.add(toastId)
}

function gcBlobUrls() {
  if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return
  const inUse = new Set()
  for (const img of images.value) {
    if (img.previewUrl?.startsWith('blob:')) inUse.add(img.previewUrl)
  }
  for (const list of [resultsByMode.value.edit, resultsByMode.value.generate, ...undoHeldItems.values()]) {
    for (const r of list) {
      if (r.previewUrl?.startsWith('blob:')) inUse.add(r.previewUrl)
      if (r.sourcePreviewUrl?.startsWith('blob:')) inUse.add(r.sourcePreviewUrl)
      if (r.task?.previewUrl?.startsWith('blob:')) inUse.add(r.task.previewUrl)
    }
  }
  for (const url of managedBlobUrls) {
    if (!inUse.has(url)) {
      URL.revokeObjectURL(url)
      managedBlobUrls.delete(url)
    }
  }
}

function attachResultMedia(result, sourceTask) {
  const next = { ...result }
  if (next.success && next.base64 && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try {
      const blob = base64ToBlob(next.base64, next.mimeType || 'image/png')
      next.blob = blob
      next.sizeBytes = blob.size
      next.mimeType = next.mimeType || blob.type || 'image/png'
      next.previewUrl = trackBlobUrl(URL.createObjectURL(blob))
      if (next.previewUrl) next.base64 = ''
    } catch { /* fallback to dataUrl in ResultViewer */ }
  }
  if (sourceTask?.mode === 'edit') {
    const srcUrl = sourceTask.previewUrl
      || sourceTask.dataUrl
      || sourceTask.referenceImages?.[0]?.previewUrl
      || ''
    if (srcUrl) next.sourcePreviewUrl = trackBlobUrl(srcUrl)
  }
  return next
}

async function cacheRemoteResultBlobIfPossible(resultId, url, runMode, resultCacheKey, capturedWsId) {
  if (!url || typeof fetch !== 'function' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) return
    const blob = await res.blob()
    if (!blob || !blob.size) return
    if (activeWorkspaceId.value !== capturedWsId) return
    const list = resultsByMode.value[runMode]
    if (!Array.isArray(list)) return
    const idx = list.findIndex(r => r.id === resultId && r.url === url && !r.blob)
    if (idx < 0) return
    const target = list[idx]
    const mimeType = (blob.type && blob.type.startsWith('image/')) ? blob.type : (target.mimeType || 'image/png')
    const previewUrl = trackBlobUrl(URL.createObjectURL(blob))
    list[idx] = {
      ...target,
      blob,
      mimeType,
      sizeBytes: blob.size,
      previewUrl,
    }
    markCacheDirty(resultCacheKey)
  } catch { /* CORS / network / timeout: keep remote URL fallback */ }
  finally {
    clearTimeout(timer)
  }
}

const isMultiRefEdit = computed(() =>
  mode.value === 'edit' && images.value.length >= 2 && settings.value.editBatchMode === 'multi'
)
const globalUploadProgress = ref(null)

const canStart = computed(() => {
  if (processing.value) return false
  if (mode.value === 'edit') {
    if (!images.value.length) return false
    if (isMultiRefEdit.value) {
      return Number.isInteger(settings.value.generationCount)
        && settings.value.generationCount >= 1
        && settings.value.generationCount <= 20
    }
    return true
  }
  return Number.isInteger(settings.value.generationCount)
    && settings.value.generationCount >= 1
    && settings.value.generationCount <= 20
})

function resolveEffectiveRetryCount() {
  const num = Number(settings.value.retryCount)
  return Number.isFinite(num) ? Math.min(30, Math.max(1, Math.round(num))) : 10
}

function resolveEffectiveTimeoutSec() {
  const num = Number(settings.value.timeoutSec)
  return Number.isFinite(num) ? Math.min(600, Math.max(15, Math.round(num))) : 120
}

function clampGenerationCount() {
  const num = Number(settings.value.generationCount)
  settings.value.generationCount = Number.isFinite(num)
    ? Math.min(20, Math.max(1, Math.round(num)))
    : 1
}

function resolveCurrentImageOptions(targetMode, fallbackGenerationSize) {
  const fallback = (settings.value.imageParamPreset === 'none' && targetMode === 'generate')
    ? fallbackGenerationSize
    : undefined
  return resolveImageRequestOptions(settings.value, fallback)
}

const actionLabel = computed(() => {
  if (processing.value) return mode.value === 'edit' ? t('progress.processingBtn') : t('progress.generating')
  const count = Math.min(20, Math.max(1, Math.round(Number(settings.value.generationCount) || 1)))
  if (isMultiRefEdit.value) {
    return t('progress.multiRefBtn', { count })
  }
  if (mode.value === 'edit') {
    const imgCount = images.value.length
    if (imgCount > 0 && count > 1) {
      return imgCount === 1
        ? t('progress.startProcessCount', { count })
        : t('progress.startProcessMatrix', { images: imgCount, count, total: imgCount * count })
    }
    return t('progress.startProcessImages', { count: imgCount })
  }
  return t('progress.startGenerate', { count })
})

function switchMode(nextMode) {
  if (processing.value || mode.value === nextMode) return
  mode.value = nextMode
  safeSetStorage('image-processor-mode', nextMode)
}

function addImages(newImages) {
  for (const img of newImages) {
    trackBlobUrl(img.previewUrl)
  }
  images.value.push(...newImages)
  markCacheDirty('inputs')
}

function removeImage(id) {
  const idx = images.value.findIndex(i => i.id === id)
  if (idx < 0) return
  const removed = images.value[idx]
  images.value = images.value.filter(i => i.id !== id)
  markCacheDirty('inputs')
  registerUndoToast(t('gallery.removedUndo', { name: removed.name }), [removed], () => {
    const next = [...images.value]
    if (!next.some(i => i.id === removed.id)) {
      next.splice(Math.min(idx, next.length), 0, removed)
      images.value = next
      markCacheDirty('inputs')
    }
  })
}

function clearImages() {
  if (!images.value.length) return
  const snapshot = [...images.value]
  images.value = []
  markCacheDirty('inputs')
  registerUndoToast(t('gallery.clearedUndo', { count: snapshot.length }), snapshot, () => {
    const existingIds = new Set(images.value.map(i => i.id))
    const merged = [...snapshot.filter(i => !existingIds.has(i.id)), ...images.value]
    images.value = merged
    markCacheDirty('inputs')
  })
}

function reorderImages({ fromIndex, toIndex }) {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= images.value.length || toIndex >= images.value.length) {
    return
  }
  const next = [...images.value]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved)
  images.value = next
  markCacheDirty('inputs')
}

function updateImagePrompt({ id, customPrompt }) {
  const target = images.value.find(img => img.id === id)
  if (!target) return
  target.customPrompt = customPrompt
  markCacheDirty('inputs')
  notify.success(customPrompt ? t('gallery.customPromptSaved', { name: target.name }) : t('gallery.customPromptCleared', { name: target.name }))
}

function updateImageMask({ id, maskBlob, customPrompt, maskKeepRatio }) {
  const target = images.value.find(img => img.id === id)
  if (!target) return
  target.maskBlob = maskBlob || null
  target.maskKeepRatio = maskKeepRatio !== false
  if (typeof customPrompt === 'string') {
    target.customPrompt = customPrompt
  }
  const maskKey = `${workspaceBlobPrefix(activeWorkspaceId.value)}mask:${id}`
  savedBlobKeys.delete(maskKey)
  if (!maskBlob) needsBlobPrune = true
  markCacheDirty('inputs')
  notify.success(maskBlob ? t('gallery.maskSaved', { name: target.name }) : t('gallery.maskCleared', { name: target.name }))
}

function updateEditBatchMode(nextMode) {
  const resolved = nextMode === 'multi' ? 'multi' : 'each'
  settings.value.editBatchMode = resolved
  if (resolved === 'multi' && images.value.some(img => Boolean(img.maskBlob))) {
    notify.info(t('gallery.multiRefMaskNotice'))
  }
}

function validateBeforeRun(requireImagesOrPrompt = true) {
  const isLocalEndpoint = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(\/|$)/i.test(settings.value.baseUrl || '')
  if (!settings.value.apiKey && !isLocalEndpoint) {
    notify.warning(t('validation.missingApiKey'))
    return false
  }
  if (!settings.value.model) {
    notify.warning(t('validation.missingModel'))
    return false
  }
  if (!requireImagesOrPrompt) return true
  if (mode.value === 'edit' && !images.value.length) {
    notify.warning(t('validation.missingImages'))
    return false
  }
  if (!Number.isInteger(settings.value.generationCount) || settings.value.generationCount < 1 || settings.value.generationCount > 20) {
    notify.warning(t('validation.invalidCount'))
    return false
  }
  return true
}

function captureRunMeta() {
  const s = settings.value
  const provider = Array.isArray(s.providers)
    ? s.providers.find(p => p.id === s.activeProviderId)
    : null
  const modelEntry = Array.isArray(provider?.models)
    ? provider.models.find(m => m.id === s.model)
    : null
  return {
    providerId: s.activeProviderId || '',
    model: s.model || '',
    modelName: modelEntry?.name || s.model || '',
    apiMode: s.apiMode === 'chat' ? 'chat' : 'images',
    paramSnapshot: {
      imageParamPreset: s.imageParamPreset || 'none',
      openaiSize: s.openaiSize || 'auto',
      openaiResolution: s.openaiResolution || '1K',
      openaiQuality: s.openaiQuality || 'auto',
      openaiBackground: s.openaiBackground || 'auto',
      openaiOutputFormat: s.openaiOutputFormat || 'auto',
      openaiOutputCompression: s.openaiOutputCompression ?? 100,
      openaiModeration: s.openaiModeration || 'auto',
      googleAspectRatio: s.googleAspectRatio || 'auto',
      googleImageSize: s.googleImageSize || 'auto',
      generationSize: s.generationSize || 'auto',
    },
  }
}

function handleReuseParams(item) {
  if (processing.value) return
  const task = item?.task
  if (!task || typeof task !== 'object') {
    notify.warning(t('result.noReusableParams'))
    return
  }

  const parts = []
  if (task.userPrompt) {
    promptRef.value?.setUserPrompt?.(task.userPrompt)
    parts.push(t('result.reusePartPrompt'))
  }

  let modelNote = ''
  if (task.model) {
    const providers = Array.isArray(settings.value.providers) ? settings.value.providers : []
    const provider = (task.providerId && providers.find(p => p.id === task.providerId))
      || providers.find(p => Array.isArray(p.models) && p.models.some(m => m.id === task.model))
      || null
    const modelEntry = provider?.models?.find(m => m.id === task.model) || null
    if (provider && modelEntry) {
      settings.value.activeProviderId = provider.id
      settings.value.baseUrl = provider.url
      settings.value.apiKey = provider.apiKey || ''
      settings.value.model = modelEntry.id
      settings.value.apiMode = task.apiMode || (modelEntry.apiMode === 'chat' ? 'chat' : 'images')
      modelNote = modelEntry.name || modelEntry.id
      parts.push(t('result.reusePartModel'))
    } else {
      modelNote = t('result.reuseModelMissing', { name: task.modelName || task.model })
    }
  }

  const snap = task.paramSnapshot
  if (snap && typeof snap === 'object') {
    const keys = [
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
      'generationSize',
    ]
    for (const k of keys) {
      if (snap[k] !== undefined) settings.value[k] = snap[k]
    }
    parts.push(t('result.reusePartParams'))
  }

  if (parts.length) {
    const partJoiner = locale.value === 'en' ? ', ' : '、'
    const noteText = modelNote ? (locale.value === 'en' ? ` (${modelNote})` : `（${modelNote}）`) : ''
    notify.success(t('result.reusedParams', { parts: parts.join(partJoiner), note: noteText }))
  } else {
    notify.info(t('result.noReusableFields'))
  }
}

async function startProcessing() {
  if (!validateBeforeRun(true)) return

  const prompts = promptRef.value?.prompts || { systemPrompt: '', userPrompt: '' }

  if (mode.value === 'generate' && !prompts.userPrompt?.trim()) {
    notify.warning(t('validation.missingGeneratePrompt'))
    return
  }

  const imageOptions = resolveCurrentImageOptions(mode.value, settings.value.generationSize)
  const useMultiRef = isMultiRefEdit.value
  const runMeta = captureRunMeta()

  const tasks = mode.value === 'edit'
    ? (useMultiRef
        ? Array.from({ length: settings.value.generationCount }, (_, index) => ({
            id: `multi-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`,
            name: settings.value.generationCount > 1
              ? t('progress.multiRefTaskIndexed', { index: String(index + 1).padStart(2, '0') })
              : t('progress.multiRefTaskSingle', { count: images.value.length }),
            mode: 'edit',
            previewUrl: images.value[0]?.previewUrl || '',
            referenceImages: images.value.map(img => ({
              id: img.id,
              name: img.name,
              mimeType: img.mimeType,
              size: img.size,
              blob: img.blob,
              base64: img.base64,
              previewUrl: img.previewUrl,
            })),
            systemPrompt: prompts.systemPrompt,
            userPrompt: prompts.userPrompt,
            imageOptions,
            ...runMeta,
          }))
        : images.value.flatMap((image, index) => {
            const repeatCount = settings.value.generationCount
            return Array.from({ length: repeatCount }, (_, copyIdx) => ({
              ...image,
              id: `edit-${Date.now()}-${index}-${copyIdx}-${Math.random().toString(36).slice(2, 8)}`,
              imageId: image.id,
              name: repeatCount > 1 ? `${image.name} (${copyIdx + 1}/${repeatCount})` : image.name,
              mode: 'edit',
              systemPrompt: prompts.systemPrompt,
              userPrompt: image.customPrompt?.trim() || prompts.userPrompt,
              imageOptions,
              ...runMeta,
            }))
          }))
    : Array.from({ length: settings.value.generationCount }, (_, index) => ({
        id: `generate-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`,
        name: t('progress.generatedTaskName', { index: String(index + 1).padStart(2, '0') }),
        mode: 'generate',
        systemPrompt: prompts.systemPrompt,
        userPrompt: prompts.userPrompt,
        generationSize: settings.value.generationSize,
        imageOptions,
        ...runMeta,
      }))

  const effectiveConcurrency = Math.min(20, Math.max(1, Number(settings.value.concurrency) || 9))
  const effectiveRetryCount = resolveEffectiveRetryCount()
  const effectiveTimeoutSec = resolveEffectiveTimeoutSec()
  const runMode = mode.value
  const resultCacheKey = runMode === 'generate' ? 'results-generate' : 'results-edit'
  const capturedWsId = activeWorkspaceId.value

  recordPromptHistory(runMode, prompts.userPrompt, settings.value.model)
  if (cacheEnabled.value) {
    if (runMode === 'edit') {
      await flushDirtyCache()
    }
    const activeRunKey = workspaceEntryKey(activeWorkspaceId.value, 'active-run')
    const blobPrefix = `ws:${activeWorkspaceId.value}:`
    const activeRunRes = await saveCacheEntry(activeRunKey, {
      mode: runMode,
      tasks: tasks.map(t => ({
        id: t.id,
        imageId: t.imageId || t.id,
        name: t.name,
        mode: t.mode,
        size: t.size || 0,
        width: t.width || 0,
        height: t.height || 0,
        compressed: Boolean(t.compressed),
        mimeType: t.mimeType || '',
        systemPrompt: t.systemPrompt || '',
        userPrompt: t.userPrompt || '',
        generationSize: t.generationSize || '',
        imageOptions: t.imageOptions ? { ...t.imageOptions } : undefined,
        ...(Array.isArray(t.referenceImages)
          ? {
              referenceImages: t.referenceImages.map(ref => ({
                id: ref.id,
                name: ref.name,
                mimeType: ref.mimeType,
                size: ref.size || 0,
                blobKey: `${blobPrefix}input:${ref.id}`,
              })),
            }
          : {}),
      })),
    })
    reportCacheWriteFailure(activeRunRes)
  }

  try {
    await processAll(tasks, {
      baseUrl: settings.value.baseUrl,
      apiKey: settings.value.apiKey,
      model: settings.value.model,
      apiMode: settings.value.apiMode,
      retry429: settings.value.retry429,
      retryRules: settings.value.retryRules,
      retryCount: effectiveRetryCount,
      timeoutSec: effectiveTimeoutSec,
      concurrency: (runMode === 'edit' && !useMultiRef)
        ? effectiveConcurrency
        : Math.min(tasks.length, effectiveConcurrency),
      generationSize: settings.value.generationSize,
      imageOptions,
      systemPrompt: prompts.systemPrompt,
      userPrompt: prompts.userPrompt,
    }, (result) => {
      const decorated = attachResultMedia(
        {
          ...result,
          imageId: result.task?.imageId || result.imageId || result.id,
        },
        result.task
      )
      const list = resultsByMode.value[runMode]
      const idx = list.findIndex(r => r.id === decorated.id)
      if (idx >= 0) {
        list.splice(idx, 1)
      }
      list.push(decorated)
      gcBlobUrls()
      markCacheDirty(resultCacheKey)
      if (decorated.success && !decorated.blob && !decorated.base64 && decorated.url) {
        cacheRemoteResultBlobIfPossible(decorated.id, decorated.url, runMode, resultCacheKey, capturedWsId)
      }
    })
  } finally {
    if (cacheEnabled.value) {
      await saveCacheEntry(workspaceEntryKey(activeWorkspaceId.value, 'active-run'), null)
      dirtyCacheKeys.add(resultCacheKey)
      dirtyCacheKeys.add('logs')
      await flushDirtyCache()
    }
  }
}

function clearResults() {
  if (processing.value) return
  const targetMode = mode.value
  const targetKey = targetMode === 'generate' ? 'results-generate' : 'results-edit'
  const snapshot = [...resultsByMode.value[targetMode]]
  if (!snapshot.length) return
  resultsByMode.value[targetMode] = []
  markCacheDirty(targetKey)
  registerUndoToast(t('result.clearedResultsUndo', { count: snapshot.length }), snapshot, () => {
    const current = resultsByMode.value[targetMode]
    const existingIds = new Set(current.map(r => r.id))
    resultsByMode.value[targetMode] = [...snapshot.filter(r => !existingIds.has(r.id)), ...current]
    markCacheDirty(targetKey)
  })
}

function removeResult(targetResult) {
  if (processing.value || !targetResult || targetResult.retrying) return
  const targetMode = mode.value
  const targetKey = targetMode === 'generate' ? 'results-generate' : 'results-edit'
  const current = resultsByMode.value[targetMode]
  const idx = current.findIndex(r => r.id === targetResult.id)
  if (idx < 0) return
  const removed = current[idx]
  resultsByMode.value[targetMode] = current.filter(r => r.id !== targetResult.id)
  markCacheDirty(targetKey)
  registerUndoToast(t('gallery.removedUndo', { name: removed.name }), [removed], () => {
    const list = [...resultsByMode.value[targetMode]]
    if (!list.some(r => r.id === removed.id)) {
      list.splice(Math.min(idx, list.length), 0, removed)
      resultsByMode.value[targetMode] = list
      markCacheDirty(targetKey)
    }
  })
}

function removeResults(targetResults) {
  if (processing.value || !Array.isArray(targetResults) || !targetResults.length) return
  const targetMode = mode.value
  const targetKey = targetMode === 'generate' ? 'results-generate' : 'results-edit'
  const current = resultsByMode.value[targetMode]
  const idSet = new Set(targetResults.filter(r => r && !r.retrying).map(r => r.id))
  if (!idSet.size) return
  const snapshot = [...current]
  const removed = current.filter(r => idSet.has(r.id) && !r.retrying)
  if (!removed.length) return
  resultsByMode.value[targetMode] = current.filter(r => !idSet.has(r.id) || r.retrying)
  markCacheDirty(targetKey)
  registerUndoToast(t('result.removedResultsUndo', { count: removed.length }), removed, () => {
    const list = resultsByMode.value[targetMode]
    const existingIds = new Set(list.map(r => r.id))
    const merged = []
    for (const item of snapshot) {
      if (existingIds.has(item.id)) {
        const latest = list.find(r => r.id === item.id)
        if (latest) merged.push(latest)
      } else {
        merged.push(item)
      }
    }
    for (const item of list) {
      if (!snapshot.some(s => s.id === item.id)) merged.push(item)
    }
    resultsByMode.value[targetMode] = merged
    markCacheDirty(targetKey)
  })
}

function clearFailedResults() {
  if (processing.value) return
  const targetMode = mode.value
  const targetKey = targetMode === 'generate' ? 'results-generate' : 'results-edit'
  const current = resultsByMode.value[targetMode]
  const snapshot = [...current]
  const removed = current.filter(r => !r.success && !r.retrying)
  if (!removed.length) return
  resultsByMode.value[targetMode] = current.filter(r => r.success || r.retrying)
  markCacheDirty(targetKey)
  registerUndoToast(t('result.clearedFailedUndo', { count: removed.length }), removed, () => {
    const list = resultsByMode.value[targetMode]
    const existingIds = new Set(list.map(r => r.id))
    const merged = []
    for (const item of snapshot) {
      if (existingIds.has(item.id)) {
        const latest = list.find(r => r.id === item.id)
        if (latest) merged.push(latest)
      } else {
        merged.push(item)
      }
    }
    for (const item of list) {
      if (!snapshot.some(s => s.id === item.id)) merged.push(item)
    }
    resultsByMode.value[targetMode] = merged
    markCacheDirty(targetKey)
  })
}

function resolveTaskForResult(item) {
  return item.task || images.value.find(i => i.id === (item.imageId || item.id)) || null
}

function handleRetry(targetResult) {
  if (processing.value || targetResult.retrying) return
  if (!validateBeforeRun(false)) return
  const task = resolveTaskForResult(targetResult)
  if (!task) {
    notify.warning(t('result.noTaskDataRetry'))
    return
  }

  const sourceId = task.id
  const replaceInPlace = !targetResult.success
  const targetId = replaceInPlace ? targetResult.id : `${sourceId}_retry_${Date.now()}`
  const displayName = replaceInPlace ? targetResult.name : t('progress.retryNameSuffix', { name: task.name })

  const runMode = targetResult.task?.mode === 'generate'
    ? 'generate'
    : (targetResult.task?.mode === 'edit' ? 'edit' : mode.value)
  const resultCacheKey = runMode === 'generate' ? 'results-generate' : 'results-edit'
  const capturedWsId = activeWorkspaceId.value
  const modeResults = resultsByMode.value[runMode]

  if (replaceInPlace) {
    const idx = modeResults.findIndex(r => r.id === targetId)
    if (idx >= 0) {
      modeResults[idx] = {
        ...modeResults[idx],
        success: false,
        retrying: true,
        error: t('common.requesting'),
      }
    }
  } else {
    modeResults.push({
      id: targetId,
      imageId: sourceId,
      task,
      sourcePreviewUrl: targetResult.sourcePreviewUrl || task.previewUrl || task.dataUrl || '',
      name: displayName,
      success: false,
      retrying: true,
      error: t('common.requesting'),
    })
  }
  markCacheDirty(resultCacheKey)

  const currentPrompts = promptRef.value?.prompts || { systemPrompt: '', userPrompt: '' }
  const prompts = {
    systemPrompt: task.systemPrompt ?? currentPrompts.systemPrompt,
    userPrompt: task.userPrompt ?? currentPrompts.userPrompt,
  }

  const retryMeta = captureRunMeta()
  const mergedTask = {
    ...task,
    providerId: retryMeta.providerId,
    model: retryMeta.model,
    modelName: retryMeta.modelName,
    apiMode: retryMeta.apiMode,
    paramSnapshot: task.paramSnapshot || retryMeta.paramSnapshot,
  }

  retryTask(mergedTask, {
    baseUrl: settings.value.baseUrl,
    apiKey: settings.value.apiKey,
    model: settings.value.model,
    apiMode: settings.value.apiMode,
    retry429: settings.value.retry429,
    retryRules: settings.value.retryRules,
    retryCount: resolveEffectiveRetryCount(),
    timeoutSec: resolveEffectiveTimeoutSec(),
    concurrency: settings.value.concurrency,
    generationSize: mergedTask.generationSize ?? settings.value.generationSize,
    imageOptions: mergedTask.imageOptions ?? resolveCurrentImageOptions(runMode, mergedTask.generationSize),
    systemPrompt: prompts.systemPrompt,
    userPrompt: prompts.userPrompt,
    resultId: targetId,
  }, (result) => {
    const list = resultsByMode.value[runMode]
    const idx = list.findIndex(r => r.id === targetId)
    if (idx >= 0) {
      const decorated = attachResultMedia(
        { ...result, id: targetId, imageId: sourceId, task: mergedTask, name: displayName, retrying: false },
        mergedTask
      )
      list[idx] = decorated
      gcBlobUrls()
      markCacheDirty(resultCacheKey)
      if (decorated.success && !decorated.blob && !decorated.base64 && decorated.url) {
        cacheRemoteResultBlobIfPossible(decorated.id, decorated.url, runMode, resultCacheKey, capturedWsId)
      }
    }
  }).catch(e => {
    console.error('Retry failed:', e)
    const list = resultsByMode.value[runMode]
    const idx = list.findIndex(r => r.id === targetId)
    if (idx >= 0) {
      list[idx] = { ...list[idx], retrying: false, error: e?.message || t('result.retryFailedFallback') }
      markCacheDirty(resultCacheKey)
    }
  })
}

async function handleRetryAllFailed() {
  if (processing.value) return
  if (!validateBeforeRun(false)) return
  const currentPrompts = promptRef.value?.prompts || { systemPrompt: '', userPrompt: '' }
  const runMode = mode.value
  const resultCacheKey = runMode === 'generate' ? 'results-generate' : 'results-edit'
  const capturedWsId = activeWorkspaceId.value
  const modeResults = resultsByMode.value[runMode]
  const entries = []

  for (let i = 0; i < modeResults.length; i++) {
    const item = modeResults[i]
    if (item.success || item.retrying) continue
    const task = resolveTaskForResult(item)
    if (!task) continue
    modeResults[i] = { ...item, retrying: true, error: t('common.requesting') }
    entries.push({
      resultId: item.id,
      displayName: item.name,
      sourceId: task.id,
      task,
      config: {
        generationSize: task.generationSize ?? settings.value.generationSize,
        imageOptions: task.imageOptions ?? resolveCurrentImageOptions(runMode, task.generationSize),
        systemPrompt: task.systemPrompt ?? currentPrompts.systemPrompt,
        userPrompt: task.userPrompt ?? currentPrompts.userPrompt,
      },
    })
  }

  if (!entries.length) return
  markCacheDirty(resultCacheKey)

  const concurrency = Math.min(20, Math.max(1, Number(settings.value.concurrency) || 9))

  try {
    await retryTasks(entries, {
      baseUrl: settings.value.baseUrl,
      apiKey: settings.value.apiKey,
      model: settings.value.model,
      apiMode: settings.value.apiMode,
      retry429: settings.value.retry429,
      retryRules: settings.value.retryRules,
      retryCount: resolveEffectiveRetryCount(),
      timeoutSec: resolveEffectiveTimeoutSec(),
      concurrency,
    }, (entry, result) => {
      const list = resultsByMode.value[runMode]
      const idx = list.findIndex(r => r.id === entry.resultId)
      if (idx >= 0) {
        const decorated = attachResultMedia(
          {
            ...result,
            id: entry.resultId,
            imageId: entry.sourceId,
            task: entry.task,
            name: entry.displayName,
            retrying: false,
          },
          entry.task
        )
        list[idx] = decorated
        gcBlobUrls()
        markCacheDirty(resultCacheKey)
        if (decorated.success && !decorated.blob && !decorated.base64 && decorated.url) {
          cacheRemoteResultBlobIfPossible(decorated.id, decorated.url, runMode, resultCacheKey, capturedWsId)
        }
      }
    })
  } finally {
    const list = resultsByMode.value[runMode]
    let changed = false
    for (const entry of entries) {
      const idx = list.findIndex(r => r.id === entry.resultId)
      if (idx >= 0 && list[idx].retrying) {
        list[idx] = { ...list[idx], retrying: false, error: t('result.retryInterrupted') }
        changed = true
      }
    }
    if (changed) markCacheDirty(resultCacheKey)
    if (cacheEnabled.value) await flushDirtyCache()
  }
}

async function handleUseAsInput(result) {
  if (!result?.success) return
  try {
    let blob
    let mimeType = result.mimeType || 'image/png'
    if (result.blob) {
      blob = result.blob
      if (blob.type && blob.type.startsWith('image/')) mimeType = blob.type
    } else if (result.base64) {
      blob = base64ToBlob(result.base64, mimeType)
    } else if (result.url) {
      const res = await fetch(result.url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      blob = await res.blob()
      if (blob.type && blob.type.startsWith('image/')) mimeType = blob.type
    } else {
      notify.warning(t('result.noImageData'))
      return
    }

    const inputName = buildDownloadFilename(result.name, mimeType)
    const inputImg = await createInputImageFromBlob(blob, inputName, { mimeType })
    addImages([inputImg])

    if (mode.value === 'generate' && !processing.value) {
      switchMode('edit')
      notify.success(t('result.sentBackToEdit', { name: inputName }))
    } else {
      notify.success(t('result.sentBack', { name: inputName }))
    }
  } catch (e) {
    notify.error(t('result.sendBackFailed', { error: e?.message || t('result.sendBackCorsFallback') }))
  }
}

function hasOpenModal() {
  return Boolean(document.querySelector('.modal-overlay, .feedback-dialog-overlay, .lightbox-overlay'))
}

const pageDragging = ref(false)
let dragDepth = 0

function isFileDrag(e) {
  return Array.from(e.dataTransfer?.types || []).includes('Files')
}

function resetPageDragging() {
  dragDepth = 0
  pageDragging.value = false
}

function onGlobalDragEnter(e) {
  if (!isFileDrag(e) || hasOpenModal()) return
  e.preventDefault()
  dragDepth++
  pageDragging.value = true
}

function onGlobalDragOver(e) {
  if (!isFileDrag(e) || hasOpenModal()) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  pageDragging.value = true
}

function onGlobalDragLeave(e) {
  if (!pageDragging.value) return
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0 || e.relatedTarget === null) {
    resetPageDragging()
  }
}

async function onGlobalDrop(e) {
  resetPageDragging()
  if (!isFileDrag(e) || hasOpenModal()) return
  e.preventDefault()
  if (e.target?.closest?.('.upload-zone')) return

  const files = Array.from(e.dataTransfer?.files || []).filter(f => f.type.startsWith('image/'))
  if (!files.length) {
    notify.warning(t('uploader.noImageDetected'))
    return
  }

  globalUploadProgress.value = { done: 0, total: files.length }
  try {
    const { uploaded, compressedCount, failedCount } = await prepareUploadImagesBatch(files, {
      maxEdge: uploadMaxEdge.value,
      concurrency: 4,
      onProgress: (p) => { globalUploadProgress.value = p },
    })

    if (uploaded.length) {
      addImages(uploaded)
      const resizeNote = compressedCount > 0 ? t('uploader.resizeNote', { count: compressedCount }) : ''
      if (mode.value === 'generate' && !processing.value) {
        switchMode('edit')
        notify.success(t('uploader.droppedToEdit', { count: uploaded.length, resizeNote }))
      } else {
        notify.success(t('uploader.dropped', { count: uploaded.length, resizeNote }))
      }
    }
    if (failedCount > 0) {
      notify.warning(t('uploader.readFailedSkipped', { count: failedCount }))
    }
  } finally {
    globalUploadProgress.value = null
  }
}

async function onGlobalPaste(e) {
  if (hasOpenModal()) return
  const items = Array.from(e.clipboardData?.items || [])
  const imageItems = items.filter(item => item.kind === 'file' && item.type.startsWith('image/'))
  if (!imageItems.length) return

  const target = e.target
  const isEditable = target && (
    target.tagName === 'INPUT'
    || target.tagName === 'TEXTAREA'
    || target.isContentEditable
  )
  const hasPlainText = items.some(item => item.kind === 'string' && item.type === 'text/plain')
  if (isEditable && hasPlainText) return

  e.preventDefault()

  const now = new Date()
  const stamp = [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map(n => String(n).padStart(2, '0'))
    .join('')
  const namedFiles = []

  for (let i = 0; i < imageItems.length; i++) {
    const file = imageItems[i].getAsFile()
    if (!file) continue
    const ext = getExtFromMime(file.type || 'image/png')
    const rawName = file.name && file.name !== 'image.png'
      ? file.name
      : `${t('uploader.pastedPrefix')}-${stamp}${imageItems.length > 1 ? `-${i + 1}` : ''}.${ext}`
    const namedFile = rawName === file.name ? file : new File([file], rawName, { type: file.type || 'image/png' })
    namedFiles.push(namedFile)
  }

  if (!namedFiles.length) return
  globalUploadProgress.value = { done: 0, total: namedFiles.length }
  try {
    const { uploaded, compressedCount, failedCount } = await prepareUploadImagesBatch(namedFiles, {
      maxEdge: uploadMaxEdge.value,
      concurrency: 4,
      onProgress: (p) => { globalUploadProgress.value = p },
    })

    if (uploaded.length) {
      addImages(uploaded)
      const resizeNote = compressedCount > 0 ? t('uploader.resizeNote', { count: compressedCount }) : ''
      if (mode.value === 'generate' && !processing.value) {
        switchMode('edit')
        notify.success(t('uploader.pastedToEdit', { count: uploaded.length, resizeNote }))
      } else {
        notify.success(t('uploader.pasted', { count: uploaded.length, resizeNote }))
      }
    }
    if (failedCount > 0) {
      notify.warning(t('uploader.pastedReadFailedSkipped', { count: failedCount }))
    }
  } finally {
    globalUploadProgress.value = null
  }
}

function flushCacheOnLeave() {
  if (cacheEnabled.value && (cachePersistTimer || dirtyCacheKeys.size)) {
    flushDirtyCache()
  }
}

const tabId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const multiTabWarnedWs = new Set()
let tabChannel = null

function broadcastTabState(type = 'hello') {
  if (!tabChannel) return
  try {
    tabChannel.postMessage({
      type,
      tabId,
      workspaceId: activeWorkspaceId.value,
      cacheEnabled: cacheEnabled.value,
    })
  } catch { /* ignore */ }
}

function handleTabMessage(event) {
  const data = event?.data
  if (!data || data.tabId === tabId) return
  if (data.type !== 'hello' && data.type !== 'ack') return
  if (data.type === 'hello') {
    broadcastTabState('ack')
  }
  if (data.workspaceId === activeWorkspaceId.value && (cacheEnabled.value || data.cacheEnabled)) {
    if (!multiTabWarnedWs.has(data.workspaceId)) {
      multiTabWarnedWs.add(data.workspaceId)
      notify.warning(t('workspace.multiTabWarning'))
    }
  }
}

function onWorkspacesStorageChange(e) {
  if (e.key !== WORKSPACES_STORAGE_KEY || !e.newValue) return
  const synced = loadWorkspacesState()
  workspaces.value = synced.workspaces
  if (!synced.workspaces.some(ws => ws.id === activeWorkspaceId.value)) {
    notify.warning(t('workspace.deletedElsewhereWarning'))
  }
}

onMounted(() => {
  window.addEventListener('paste', onGlobalPaste)
  window.addEventListener('dragenter', onGlobalDragEnter)
  window.addEventListener('dragover', onGlobalDragOver)
  window.addEventListener('dragleave', onGlobalDragLeave)
  window.addEventListener('drop', onGlobalDrop)
  window.addEventListener('blur', resetPageDragging)
  window.addEventListener('pagehide', flushCacheOnLeave)
  window.addEventListener('beforeunload', flushCacheOnLeave)
  window.addEventListener('storage', onWorkspacesStorageChange)
  if (typeof BroadcastChannel === 'function') {
    try {
      tabChannel = new BroadcastChannel('image-processor-tab-sync')
      tabChannel.addEventListener('message', handleTabMessage)
      broadcastTabState('hello')
    } catch {
      tabChannel = null
    }
  }
  if (cacheHydrating.value) {
    cacheHydrateGuardTimer = setTimeout(finishCacheHydration, 400)
  }
  restoreFromLocalCache()
})
onBeforeUnmount(() => {
  window.removeEventListener('paste', onGlobalPaste)
  window.removeEventListener('dragenter', onGlobalDragEnter)
  window.removeEventListener('dragover', onGlobalDragOver)
  window.removeEventListener('dragleave', onGlobalDragLeave)
  window.removeEventListener('drop', onGlobalDrop)
  window.removeEventListener('blur', resetPageDragging)
  window.removeEventListener('pagehide', flushCacheOnLeave)
  window.removeEventListener('beforeunload', flushCacheOnLeave)
  window.removeEventListener('storage', onWorkspacesStorageChange)
  if (tabChannel) {
    tabChannel.removeEventListener('message', handleTabMessage)
    tabChannel.close()
    tabChannel = null
  }
  cancelModeHold()
  if (suppressResetTimer) {
    clearTimeout(suppressResetTimer)
    suppressResetTimer = null
  }
  if (cacheHydrateGuardTimer) {
    clearTimeout(cacheHydrateGuardTimer)
    cacheHydrateGuardTimer = null
  }
  if (cachePersistTimer) {
    clearTimeout(cachePersistTimer)
    cachePersistTimer = null
  }
  for (const url of managedBlobUrls) {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url)
    }
  }
  managedBlobUrls.clear()
})
</script>

<template>
  <div class="app" :class="{ 'is-hydrating': cacheHydrating }">
    <header class="header">
      <div class="header-inner">
        <div class="brand">
          <div class="brand-mark" aria-hidden="true">
            <img class="brand-mark-img" :src="brandLogoUrl" alt="" width="34" height="34" />
          </div>
          <div class="brand-text">
            <h1>ai-img-lite <span class="version-pill">v2.3</span></h1>
            <span class="subtitle">{{ t('header.subtitle') }}</span>
          </div>
        </div>

        <TransitionGroup
          name="mode-swap"
          tag="div"
          class="header-mode-switch"
          role="tablist"
          :aria-label="t('header.modeGroupAria')"
        >
          <button
            v-for="item in modeOrder"
            :key="item"
            class="header-mode-option"
            :class="{ active: mode === item, holding: holdingMode === item }"
            :disabled="processing"
            role="tab"
            :aria-selected="mode === item"
            :title="t('header.modeSwitchTitle')"
            @pointerdown="startModeHold(item, $event)"
            @pointerup="cancelModeHold"
            @pointerleave="cancelModeHold"
            @pointercancel="cancelModeHold"
            @click="onModeClick(item)"
          >
            <svg v-if="item === 'edit'" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
            <svg v-else width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 3l1.9 5.8a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-1.9a2 2 0 0 0 1.3-1.3Z" />
            </svg>
            <span>{{ item === 'edit' ? t('common.modeEditShort') : t('common.modeGenerateShort') }}</span>
          </button>
        </TransitionGroup>

        <WorkspaceSwitcher
          :workspaces="workspaces"
          :active-id="activeWorkspaceId"
          :disabled="processing || workspaceSwitching"
          @select="switchWorkspace"
          @create="handleCreateWorkspace"
          @rename="handleRenameWorkspace"
          @delete="handleDeleteWorkspace"
        />

        <div class="header-actions">
          <LocalCacheControl
            :enabled="cacheEnabled"
            :stats="cacheStats"
            :exporting="exportingArchive"
            :processing="processing"
            :has-any-data="hasAnyWorkspaceData"
            :migration-summary="migrationSummary"
            :build-export-json="buildMigrationExportJson"
            :apply-import-migration="handleApplyImportMigration"
            @toggle="toggleLocalCache"
            @export-archive="handleExportArchive"
            @export-and-clear="handleExportAndClearCache"
            @clear-cache="handleClearAllCache"
          />
          <button
            class="btn-lang"
            type="button"
            data-testid="lang-toggle"
            @click="toggleLocale"
            :title="t('header.langSwitchTitle')"
            :aria-label="t('header.langSwitchAria')"
          >{{ t('header.langSwitchLabel') }}</button>
          <button
            class="btn-theme"
            type="button"
            @click="toggleDarkMode"
            :title="darkMode ? t('header.themeToLight') : t('header.themeToDark')"
            :aria-label="darkMode ? t('header.themeToLight') : t('header.themeToDark')"
          >
            <svg v-if="darkMode" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
            </svg>
            <svg v-else width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          </button>
          <div
            class="header-count-control"
            role="group"
            :aria-label="t('header.countGroupAria')"
          >
            <span class="header-count-label">{{ t('header.countLabel') }}</span>
            <div class="header-count-stepper">
              <button
                type="button"
                :aria-label="t('header.countDecreaseAria')"
                :disabled="processing || settings.generationCount <= 1"
                @click="settings.generationCount = Math.max(1, (Number(settings.generationCount) || 1) - 1)"
              >−</button>
              <input
                v-model.number="settings.generationCount"
                type="number"
                min="1"
                max="20"
                step="1"
                :aria-label="t('header.countGroupAria')"
                :disabled="processing"
                @change="clampGenerationCount"
                @blur="clampGenerationCount"
              />
              <button
                type="button"
                :aria-label="t('header.countIncreaseAria')"
                :disabled="processing || settings.generationCount >= 20"
                @click="settings.generationCount = Math.min(20, (Number(settings.generationCount) || 1) + 1)"
              >+</button>
            </div>
          </div>
          <button
            class="btn btn-primary btn-large btn-header-start"
            :disabled="!canStart"
            @click="startProcessing"
          >
            {{ actionLabel }}
          </button>
        </div>
      </div>
    </header>

    <main class="main">
      <aside class="sidebar">
        <ApiSettings ref="apiSettingsRef" :settings="settings" :mode="mode" @reset="resetApi" />
        <PromptSettings
          ref="promptRef"
          :mode="mode"
          :history="promptHistory"
          @clear-history="handleClearPromptHistory"
          @draft-change="handlePromptDraftChange"
        />
      </aside>

      <section class="content">
        <ImageParamBar :settings="settings" :mode="mode" />
        <div class="workspace-stage" :class="{ 'is-generate': mode === 'generate' }">
          <Transition name="input-collapse">
            <div v-if="mode === 'edit'" class="input-panel-collapse">
              <div class="panel input-panel" :class="{ 'has-images': images.length > 0 }">
                <ImageUploader
                  :max-edge="uploadMaxEdge"
                  :compact="images.length > 0"
                  :loading-progress="globalUploadProgress"
                  @update:max-edge="updateUploadMaxEdge"
                  @upload="addImages"
                />
                <ImageGallery
                  :images="images"
                  embedded
                  :batch-mode="settings.editBatchMode"
                  :processing="processing"
                  :api-mode="settings.apiMode"
                  @remove="removeImage"
                  @clear="clearImages"
                  @reorder="reorderImages"
                  @update-prompt="updateImagePrompt"
                  @update-mask="updateImageMask"
                  @update:batch-mode="updateEditBatchMode"
                />
              </div>
            </div>
          </Transition>

          <ResultViewer
            ref="resultViewerRef"
            :results="currentResults"
            :mode="mode"
            :processing="processing"
            @retry="handleRetry"
            @retry-all-failed="handleRetryAllFailed"
            @use-as-input="handleUseAsInput"
            @reuse-params="handleReuseParams"
            @remove-item="removeResult"
            @remove-items="removeResults"
            @clear-failed="clearFailedResults"
            @clear="clearResults"
          >
            <template #progress>
              <BatchProgress :current="progress.current" :total="progress.total" inline @cancel="cancel" />
            </template>
          </ResultViewer>
        </div>
      </section>
    </main>

    <div class="log-wrap">
      <RequestLog :logs="logs" :processing="processing" @clear="handleClearLogs" />
    </div>

    <footer class="app-footer">
      <span>ai-img-lite</span>
      <span class="app-footer-dot" aria-hidden="true">·</span>
      <span>MIT</span>
      <span class="app-footer-dot" aria-hidden="true">·</span>
      <a
        class="app-footer-link"
        href="https://github.com/xc0cc/ai-img-lite"
        target="_blank"
        rel="noopener noreferrer"
        :aria-label="t('header.githubAria')"
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
        </svg>
        <span>GitHub</span>
      </a>
    </footer>

    <div v-if="pageDragging" class="global-drop-overlay" aria-hidden="true">
      <div class="global-drop-card">
        <div class="global-drop-icon">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>
        </div>
        <p class="global-drop-title">{{ t('header.globalDropTitle') }}</p>
        <p class="global-drop-sub">{{ t('header.globalDropSub') }}</p>
      </div>
    </div>

    <FeedbackHost />
  </div>
</template>

<style>
:root {
  --bg-canvas: #f5f6f8;
  --bg-surface: #ffffff;
  --bg-subtle: #f8f9fb;
  --bg-muted: #eef0f4;
  --bg-header: rgba(17, 19, 24, 0.92);
  --border-header: rgba(255, 255, 255, 0.08);

  --text-primary: #111827;
  --text-secondary: #4b5563;
  --text-muted: #6b7280;

  --border-subtle: rgba(15, 23, 42, 0.08);
  --border-default: rgba(15, 23, 42, 0.13);
  --border-strong: rgba(15, 23, 42, 0.22);

  --accent: #4f46e5;
  --accent-hover: #4338ca;
  --accent-soft: rgba(79, 70, 229, 0.09);
  --accent-ring: rgba(79, 70, 229, 0.2);

  --success: #15803d;
  --success-soft: rgba(22, 163, 74, 0.11);
  --warning: #b45309;
  --warning-soft: rgba(217, 119, 6, 0.12);
  --danger: #dc2626;
  --danger-hover: #b91c1c;
  --danger-soft: rgba(220, 38, 38, 0.10);
  --info: #2563eb;
  --info-soft: rgba(37, 99, 235, 0.10);

  --radius-sm: 8px;
  --radius-md: 11px;
  --radius-lg: 15px;
  --radius-pill: 999px;

  --shadow-xs: 0 1px 2px rgba(15, 23, 42, 0.04);
  --shadow-sm: 0 1px 3px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.03);
  --shadow-md: 0 8px 24px rgba(15, 23, 42, 0.07);
  --shadow-modal: 0 24px 64px rgba(15, 23, 42, 0.22);
  --select-arrow: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%236b7280' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
}

.dark {
  color-scheme: dark;
  --bg-canvas: #0c0e12;
  --bg-surface: #14171f;
  --bg-subtle: #191d27;
  --bg-muted: #222735;
  --bg-header: rgba(13, 15, 20, 0.92);
  --border-header: rgba(255, 255, 255, 0.08);

  --text-primary: #f1f5f9;
  --text-secondary: #cbd5e1;
  --text-muted: #8b95a7;

  --border-subtle: rgba(255, 255, 255, 0.07);
  --border-default: rgba(255, 255, 255, 0.12);
  --border-strong: rgba(255, 255, 255, 0.22);

  --accent: #6366f1;
  --accent-hover: #818cf8;
  --accent-soft: rgba(99, 102, 241, 0.16);
  --accent-ring: rgba(99, 102, 241, 0.28);

  --success: #4ade80;
  --success-soft: rgba(74, 222, 128, 0.14);
  --warning: #fbbf24;
  --warning-soft: rgba(251, 191, 36, 0.14);
  --danger: #f87171;
  --danger-hover: #fca5a5;
  --danger-soft: rgba(248, 113, 113, 0.14);
  --info: #60a5fa;
  --info-soft: rgba(96, 165, 250, 0.14);

  --shadow-xs: 0 1px 2px rgba(0, 0, 0, 0.25);
  --shadow-sm: 0 2px 6px rgba(0, 0, 0, 0.28);
  --shadow-md: 0 10px 28px rgba(0, 0, 0, 0.42);
  --shadow-modal: 0 28px 72px rgba(0, 0, 0, 0.62);
  --select-arrow: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%238b95a7' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
}

* { margin: 0; padding: 0; box-sizing: border-box; }

html {
  scrollbar-gutter: stable;
}

body {
  font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  background: var(--bg-canvas);
  color: var(--text-primary);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

html.theme-switching *,
html.theme-switching *::before,
html.theme-switching *::after {
  transition: none !important;
}

::view-transition-old(root),
::view-transition-new(root) {
  animation-duration: 0.18s;
  animation-timing-function: ease-out;
}

.app {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  transition: opacity 0.12s ease-out;
}
.app.is-hydrating {
  opacity: 0;
  transition: none;
}

/* Sticky dark frosted header */
.header {
  flex-shrink: 0;
  position: sticky;
  top: 0;
  z-index: 40;
  background: var(--bg-header);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--border-header);
  box-shadow: 0 1px 12px rgba(0, 0, 0, 0.14);
}
.header-inner {
  max-width: 1480px;
  margin: 0 auto;
  padding: 12px 24px;
  display: flex;
  align-items: center;
  gap: 20px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 11px;
  flex-shrink: 0;
}
.brand-mark {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: linear-gradient(135deg, #4f46e5 0%, #6366f1 100%);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  box-shadow: 0 4px 12px rgba(79, 70, 229, 0.28);
  flex-shrink: 0;
}
.brand-mark-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.brand-text { display: flex; flex-direction: column; gap: 1px; }
.header h1 {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 1.02rem;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #f8fafc;
  line-height: 1.25;
}
.version-pill {
  font-size: 0.68rem;
  font-weight: 600;
  color: #94a3b8;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.1);
  padding: 1px 7px;
  border-radius: var(--radius-pill);
  letter-spacing: 0.01em;
}
.subtitle {
  font-size: 0.74rem;
  color: #94a3b8;
  line-height: 1.2;
}

/* Segmented control mode switch */
.header-mode-switch {
  display: inline-flex;
  align-items: center;
  padding: 3px;
  gap: 2px;
  border-radius: var(--radius-md);
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid rgba(255, 255, 255, 0.09);
}
.mode-swap-move {
  transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
}
.header-mode-option {
  position: relative;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: #9ca3af;
  font: inherit;
  font-size: 0.83rem;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.16s ease, color 0.16s ease, box-shadow 0.16s ease;
}
.header-mode-option > * {
  position: relative;
  z-index: 1;
}
.header-mode-option::before {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: linear-gradient(90deg, rgba(79, 70, 229, 0.28), rgba(129, 140, 248, 0.56));
  transform: scaleX(0);
  transform-origin: left center;
  opacity: 0;
  pointer-events: none;
}
.header-mode-option:last-child::before {
  background: linear-gradient(270deg, rgba(79, 70, 229, 0.28), rgba(129, 140, 248, 0.56));
  transform-origin: right center;
}
.header-mode-option.holding::before {
  opacity: 1;
  transform: scaleX(1);
  transition: transform 0.55s linear;
}
.header-mode-option:hover:not(:disabled):not(.active) {
  color: #f8fafc;
}
.header-mode-option.active {
  background: rgba(255, 255, 255, 0.16);
  color: #ffffff;
  font-weight: 600;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 1px 3px rgba(0, 0, 0, 0.28);
}
.header-mode-option:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
}
.btn-lang {
  min-width: 38px;
  height: 38px;
  padding: 0 9px;
  border-radius: var(--radius-sm);
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.07);
  color: #cbd5e1;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.btn-lang:hover {
  background: rgba(255, 255, 255, 0.14);
  color: #f8fafc;
  border-color: rgba(255, 255, 255, 0.22);
}
.btn-theme {
  width: 38px;
  height: 38px;
  border-radius: var(--radius-sm);
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.07);
  color: #cbd5e1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.btn-theme:hover {
  background: rgba(255, 255, 255, 0.15);
  color: #ffffff;
  border-color: rgba(255, 255, 255, 0.22);
}
.app-footer {
  max-width: 1480px;
  margin: 0 auto;
  padding: 6px 24px 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 0.75rem;
  color: var(--text-muted);
}
.app-footer-dot {
  opacity: 0.55;
}
.app-footer-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--text-muted);
  text-decoration: none;
  transition: color 0.15s ease;
}
.app-footer-link:hover {
  color: var(--text-primary);
}
.header-count-control {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 38px;
  padding: 0 4px 0 10px;
  border-radius: var(--radius-sm);
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.07);
  flex-shrink: 0;
}
.header-count-label {
  font-size: 0.74rem;
  font-weight: 550;
  color: #cbd5e1;
  white-space: nowrap;
}
.header-count-stepper {
  display: grid;
  grid-template-columns: 24px 32px 24px;
  align-items: stretch;
  height: 28px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(15, 23, 42, 0.35);
  overflow: hidden;
}
.header-count-stepper button,
.header-count-stepper input {
  border: none;
  background: transparent;
  color: #f8fafc;
  font: inherit;
  font-size: 0.78rem;
  padding: 0;
  text-align: center;
}
.header-count-stepper button {
  cursor: pointer;
  color: #cbd5e1;
  transition: background 0.14s ease, color 0.14s ease;
}
.header-count-stepper button:first-child { border-right: 1px solid rgba(255, 255, 255, 0.08); }
.header-count-stepper button:last-child { border-left: 1px solid rgba(255, 255, 255, 0.08); }
.header-count-stepper button:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.14);
  color: #ffffff;
}
.header-count-stepper button:disabled,
.header-count-stepper input:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.header-count-stepper input {
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  -moz-appearance: textfield;
}
.header-count-stepper input:focus { outline: none; }
.header-count-stepper input::-webkit-inner-spin-button { -webkit-appearance: none; }

/* Main workspace layout */
.main {
  width: 100%;
  display: flex;
  align-items: stretch;
  gap: 20px;
  padding: 14px 24px 12px;
  max-width: 1480px;
  margin: 0 auto;
}
.sidebar {
  width: 360px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.sidebar > .panel {
  padding: 13px 16px;
}
.sidebar .form-group {
  margin-bottom: 9px;
}
.sidebar .form-group label {
  margin-bottom: 4px;
}
.sidebar .form-group select {
  padding: 6px 28px 6px 10px;
}
.content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* Cards / Panels */
.panel {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  padding: 20px;
  box-shadow: var(--shadow-sm);
}
.panel h2 {
  font-size: 0.94rem;
  font-weight: 650;
  letter-spacing: -0.01em;
  margin-bottom: 14px;
  color: var(--text-primary);
  display: flex;
  align-items: center;
  gap: 8px;
}

/* Forms */
.form-group { margin-bottom: 13px; }
.form-group label {
  display: block;
  font-size: 0.78rem;
  font-weight: 550;
  color: var(--text-secondary);
  margin-bottom: 6px;
}
.form-group input,
.form-group textarea,
.form-group select {
  width: 100%;
  padding: 8px 11px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  font-size: 0.84rem;
  font-family: inherit;
  color: var(--text-primary);
  background: var(--bg-subtle);
  transition: border-color 0.15s ease, box-shadow 0.15s ease, background 0.15s ease;
}
.form-group select {
  appearance: none;
  -webkit-appearance: none;
  padding-right: 32px;
  background-image: var(--select-arrow);
  background-repeat: no-repeat;
  background-position: right 10px center;
  cursor: pointer;
}
.form-group input::placeholder,
.form-group textarea::placeholder {
  color: var(--text-muted);
  opacity: 0.75;
}
.form-group input:hover,
.form-group textarea:hover,
.form-group select:hover {
  border-color: var(--border-strong);
}
.form-group input:focus,
.form-group textarea:focus,
.form-group select:focus {
  outline: none;
  background: var(--bg-surface);
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-ring);
}
.form-group textarea { resize: vertical; line-height: 1.55; }

/* Buttons */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 14px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 0.83rem;
  font-weight: 550;
  font-family: inherit;
  white-space: nowrap;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease, transform 0.1s ease;
}
.btn:active:not(:disabled) { transform: translateY(0.5px); }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }

.btn-primary {
  background: var(--accent);
  color: #fff;
  box-shadow: 0 2px 8px rgba(79, 70, 229, 0.24);
}
.btn-primary:hover:not(:disabled) {
  background: var(--accent-hover);
  box-shadow: 0 4px 12px rgba(79, 70, 229, 0.32);
}

.btn-secondary {
  background: var(--bg-subtle);
  color: var(--text-secondary);
  border-color: var(--border-default);
}
.btn-secondary:hover:not(:disabled) {
  background: var(--bg-muted);
  color: var(--text-primary);
  border-color: var(--border-strong);
}

.btn-danger,
.btn-clear {
  background: var(--danger-soft);
  color: var(--danger);
  border-color: transparent;
}
.btn-danger:hover:not(:disabled),
.btn-clear:hover:not(:disabled) {
  background: var(--danger);
  color: #fff;
}

.btn-retry {
  background: var(--warning-soft);
  color: var(--warning);
  border-color: transparent;
}
.btn-retry:hover:not(:disabled) {
  background: var(--warning);
  color: #fff;
}

.btn-small {
  padding: 5px 10px;
  font-size: 0.76rem;
  font-weight: 550;
  border-radius: 7px;
  background: var(--accent-soft);
  color: var(--accent);
}
.btn-small:hover:not(:disabled) {
  background: var(--accent);
  color: #fff;
}
.btn-small.btn-retry {
  background: var(--warning-soft);
  color: var(--warning);
}
.btn-small.btn-retry:hover:not(:disabled) {
  background: var(--warning);
  color: #fff;
}

.btn-large {
  height: 38px;
  padding: 0 18px;
  font-size: 0.86rem;
  font-weight: 600;
}
.btn-header-start {
  min-width: 216px;
  font-variant-numeric: tabular-nums;
  justify-content: center;
  white-space: nowrap;
}

.panel-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.panel-actions .btn {
  flex: 1;
  min-width: 0;
  font-size: 0.8rem;
  padding: 7px 10px;
}

/* Upload zone */
.upload-zone {
  border: 1.5px dashed var(--border-strong);
  border-radius: var(--radius-lg);
  padding: 44px 24px;
  text-align: center;
  cursor: pointer;
  background: var(--bg-surface);
  transition: border-color 0.16s ease, background 0.16s ease, transform 0.16s ease, box-shadow 0.16s ease;
  box-shadow: var(--shadow-xs);
}
.upload-zone:hover,
.upload-zone.dragging {
  border-color: var(--accent);
  background: var(--accent-soft);
  box-shadow: 0 0 0 4px var(--accent-ring);
}
.upload-zone.dragging {
  transform: scale(1.005);
}
.upload-icon-badge {
  width: 48px;
  height: 48px;
  margin: 0 auto 14px;
  border-radius: 50%;
  background: var(--accent-soft);
  color: var(--accent);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.16s ease;
}
.upload-zone:hover .upload-icon-badge,
.upload-zone.dragging .upload-icon-badge {
  transform: translateY(-2px);
}
.upload-zone p {
  color: var(--text-primary);
  font-size: 0.92rem;
  font-weight: 550;
}
.upload-hint {
  font-size: 0.78rem !important;
  font-weight: 400 !important;
  color: var(--text-muted) !important;
  margin-top: 6px;
}
.upload-toolbar {
  margin-top: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.upload-resize-option {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  font-size: 0.75rem;
  color: var(--text-secondary);
}
.upload-resize-option select {
  border: none;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  outline: none;
}

.thumb-badge {
  position: absolute;
  left: 7px;
  top: 7px;
  padding: 2px 7px;
  border-radius: var(--radius-pill);
  background: rgba(15, 23, 42, 0.65);
  color: #f8fafc;
  font-size: 0.66rem;
  font-weight: 600;
  pointer-events: none;
}

.upload-zone.compact {
  flex-shrink: 0;
  padding: 10px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  text-align: left;
  border-radius: var(--radius-md);
}
.compact-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.upload-zone.compact .upload-icon-badge {
  width: 30px;
  height: 30px;
  margin: 0;
  flex-shrink: 0;
}
.upload-zone.compact p {
  font-size: 0.84rem;
}
.compact-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}
.upload-zone.compact .upload-toolbar {
  margin-top: 0;
}
.upload-zone.compact .upload-hint {
  margin-top: 0;
  white-space: nowrap;
}

/* Unified input panel & gallery/results layout */
.workspace-stage {
  min-height: 597px;
  display: flex;
  flex-direction: column;
}
.workspace-stage.is-generate {
  height: 597px;
}
.input-panel-collapse {
  flex-shrink: 0;
  height: 283px;
  margin-bottom: 12px;
  overflow: hidden;
  will-change: height, margin-bottom, opacity, transform;
}
.input-collapse-enter-active,
.input-collapse-leave-active {
  transition:
    height 0.24s cubic-bezier(0.22, 1, 0.36, 1),
    margin-bottom 0.24s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.18s ease,
    transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}
.input-collapse-enter-from,
.input-collapse-leave-to {
  height: 0;
  margin-bottom: 0;
  opacity: 0;
  transform: translateY(-8px);
}
.input-panel {
  height: 283px;
  min-height: 283px;
  padding: 13px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.input-panel .upload-zone {
  padding: 24px 24px;
  background: var(--bg-subtle);
  box-shadow: none;
}
.input-panel .upload-zone:not(.compact) {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.input-panel .upload-zone.compact {
  padding: 8px 14px;
}
.gallery-embedded {
  display: flex;
  flex-direction: column;
}
.gallery-embedded .gallery-header {
  margin-bottom: 10px;
}
.gallery-panel,
.results-panel {
  display: flex;
  flex-direction: column;
  padding: 13px 16px;
  flex: 1;
  min-height: 0;
}
.input-panel .gallery-thumb-wrap,
.results-panel:not(.is-generate) .gallery-thumb-wrap,
.results-panel:not(.is-generate) .error-placeholder,
.results-panel:not(.is-generate) .retrying-placeholder {
  aspect-ratio: auto;
  height: 116px;
}
.results-panel:not(.is-generate) .error-placeholder,
.results-panel:not(.is-generate) .retrying-placeholder {
  padding: 10px 12px;
  gap: 6px;
  overflow: hidden;
}
.results-panel:not(.is-generate) .error-msg,
.results-panel:not(.is-generate) .retrying-msg {
  -webkit-line-clamp: 3;
}
.results-panel.is-generate .gallery-strip {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.results-panel.is-generate .gallery-scroll {
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior-y: contain;
  padding-right: 4px;
  scrollbar-width: thin;
  scrollbar-color: var(--border-default) transparent;
}
.results-panel.is-generate .gallery-scroll::-webkit-scrollbar {
  display: block;
  width: 6px;
  height: 6px;
}
.results-panel.is-generate .gallery-scroll::-webkit-scrollbar-thumb {
  background: var(--border-default);
  border-radius: 999px;
}
.results-panel.is-generate .gallery {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
  gap: 14px;
  align-content: start;
}
.results-panel.is-generate .gallery-item {
  flex: none;
  width: auto;
}
.results-panel.is-generate .result-card-actions {
  gap: 6px;
}
.results-panel.is-generate .result-card-actions .btn {
  padding: 5px 6px;
  font-size: 0.74rem;
}
.gallery-strip {
  position: relative;
}
.gallery-scroll {
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  -ms-overflow-style: none;
}
.gallery-scroll::-webkit-scrollbar {
  display: none;
  width: 0;
  height: 0;
}
.gallery-arrow {
  position: absolute;
  top: 58px;
  transform: translateY(-50%);
  z-index: 4;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  border: 1px solid var(--border-default);
  background: var(--bg-surface);
  color: var(--text-primary);
  font-size: 1.25rem;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: var(--shadow-md);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.16s ease, background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}
.gallery-strip:hover .gallery-arrow,
.gallery-arrow:focus-visible {
  opacity: 0.94;
  pointer-events: auto;
}
.gallery-arrow:hover {
  background: var(--accent);
  color: #fff;
  border-color: var(--accent);
}
.gallery-arrow-left { left: 6px; }
.gallery-arrow-right { right: 6px; }
@media (hover: none) {
  .gallery-arrow { display: none; }
}
.results-empty {
  flex: 1;
  min-height: 112px;
  padding: 28px 18px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  text-align: center;
  border: 1px dashed var(--border-default);
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  color: var(--text-muted);
  font-size: 0.83rem;
}
.results-empty-icon {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--bg-muted);
  color: var(--text-muted);
  display: flex;
  align-items: center;
  justify-content: center;
}
.progress-panel {
  flex-shrink: 0;
  padding: 14px 18px;
}
.progress-panel.progress-inline {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 3px 4px 3px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  max-width: 100%;
}
.progress-panel.progress-inline .progress-text {
  font-size: 0.76rem;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.progress-panel.progress-inline .progress-bar {
  width: 96px;
  height: 6px;
  flex-shrink: 0;
}
.progress-panel.progress-inline .progress-percent {
  font-size: 0.7rem;
  padding: 1px 6px;
  white-space: nowrap;
}
.progress-panel.progress-inline .progress-cancel {
  padding: 3px 9px;
  font-size: 0.74rem;
  border-radius: 6px;
}
.results-panel .results-toolbar,
.results-panel .download-notice {
  flex-shrink: 0;
}
.gallery-panel .gallery-header,
.results-panel .results-header {
  flex-shrink: 0;
  margin-bottom: 10px;
}

.results-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.results-toolbar-right {
  display: flex;
  align-items: center;
  gap: 12px;
}
.results-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 34px;
  margin-bottom: 10px;
  flex-wrap: wrap;
}
.filter-pills {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
}
.filter-pill {
  padding: 4px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.76rem;
  font-weight: 550;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}
.filter-pill:hover { color: var(--text-primary); }
.filter-pill.active {
  background: var(--bg-surface);
  color: var(--accent);
  box-shadow: var(--shadow-xs);
}
.text-link-action {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-size: 0.76rem;
  font-weight: 550;
  cursor: pointer;
}
.text-link-action:hover { text-decoration: underline; }
.filter-empty {
  padding: 28px 16px;
  text-align: center;
  font-size: 0.82rem;
  color: var(--text-muted);
  border: 1px dashed var(--border-default);
  border-radius: var(--radius-md);
}

.gallery-item.selected {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-ring);
}
.select-check {
  position: absolute;
  top: 7px;
  left: 7px;
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s ease;
}
.gallery-item:hover .select-check,
.gallery.has-selection .select-check,
.select-check.checked,
.select-check:focus-within {
  opacity: 1;
}
@media (hover: none) {
  .select-check { opacity: 1; }
}
.select-check input {
  position: absolute;
  opacity: 0;
  width: 0;
  height: 0;
}
.select-check-box {
  width: 19px;
  height: 19px;
  border-radius: 6px;
  border: 1.5px solid rgba(255, 255, 255, 0.85);
  background: rgba(15, 23, 42, 0.48);
  backdrop-filter: blur(4px);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background 0.14s ease, border-color 0.14s ease;
}
.select-check.checked .select-check-box {
  background: var(--accent);
  border-color: var(--accent);
}
.select-check.checked .select-check-box::after {
  content: '';
  width: 5px;
  height: 9px;
  border: solid #fff;
  border-width: 0 2px 2px 0;
  transform: rotate(45deg) translate(-0.5px, -1px);
}
.btn-small.btn-secondary-soft {
  background: var(--bg-muted);
  color: var(--text-secondary);
}
.btn-small.btn-secondary-soft:hover:not(:disabled) {
  background: var(--border-strong);
  color: var(--text-primary);
}
.btn.btn-danger-soft {
  background: var(--danger-soft);
  color: var(--danger);
  border: 1px solid rgba(239, 68, 68, 0.28);
}
.btn.btn-danger-soft:hover:not(:disabled) {
  background: var(--danger);
  border-color: var(--danger);
  color: #fff;
}
.result-remove-btn {
  position: absolute;
  top: 7px;
  right: 7px;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 50%;
  background: rgba(15, 23, 42, 0.66);
  backdrop-filter: blur(4px);
  color: #f8fafc;
  font-size: 0.92rem;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s ease, background 0.15s ease, border-color 0.15s ease;
  z-index: 2;
}
.gallery-item:hover .result-remove-btn,
.result-remove-btn:focus-visible {
  opacity: 1;
}
.result-remove-btn:hover:not(:disabled) {
  background: var(--danger);
  border-color: var(--danger);
  color: #fff;
}
.result-remove-btn:disabled {
  cursor: not-allowed;
}
.gallery-item:hover .result-duration-pill {
  opacity: 0;
}
@media (hover: none) {
  .result-remove-btn { opacity: 1; }
  .result-duration-pill { right: 34px; }
}
.btn-small.btn-active-pill {
  background: var(--accent);
  color: #fff;
}

/* Gallery & Result grid */
.gallery-header,
.results-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
  flex-wrap: wrap;
}
.results-header {
  min-height: 34px;
}
.results-header-left {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  min-width: 0;
}
.gallery-header h2,
.results-header h2 { margin-bottom: 0; }
.count-pill {
  font-size: 0.73rem;
  font-weight: 600;
  color: var(--text-secondary);
  background: var(--bg-muted);
  border: 1px solid var(--border-subtle);
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-shrink: 0;
}

.gallery {
  display: flex;
  flex-wrap: nowrap;
  align-items: stretch;
  gap: 12px;
}
.gallery-item {
  position: relative;
  flex: 0 0 148px;
  width: 148px;
  display: flex;
  flex-direction: column;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
  overflow: hidden;
  transition: border-color 0.16s ease, box-shadow 0.16s ease, transform 0.16s ease;
}
.gallery-item:hover {
  border-color: var(--border-default);
  box-shadow: var(--shadow-md);
}
.gallery-thumb-wrap {
  position: relative;
  width: 100%;
  aspect-ratio: 1;
  overflow: hidden;
  background: var(--bg-muted);
}
.gallery-thumb-wrap.clickable { cursor: zoom-in; }
.gallery-item img {
  width: 100%;
  height: 100%;
  aspect-ratio: 1;
  object-fit: cover;
  display: block;
  transition: transform 0.24s ease;
}
.gallery-item:hover img {
  transform: scale(1.03);
}
.result-duration-pill {
  position: absolute;
  top: 7px;
  right: 7px;
  padding: 2px 6px;
  border-radius: var(--radius-pill);
  background: rgba(15, 23, 42, 0.66);
  backdrop-filter: blur(4px);
  color: #f8fafc;
  font-size: 0.64rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
.result-meta-bar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 14px 7px 5px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  background: linear-gradient(to top, rgba(15, 23, 42, 0.72), transparent);
  color: #f8fafc;
  font-size: 0.63rem;
  font-weight: 550;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
.lightbox-spec-pill {
  font-size: 0.72rem;
  font-weight: 550;
  color: var(--text-secondary);
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  white-space: nowrap;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}
.gallery-info {
  padding: 8px;
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--bg-surface);
  border-top: 1px solid var(--border-subtle);
}
.gallery-info.result-footer {
  flex-direction: column;
  align-items: stretch;
  gap: 7px;
}
.gallery-name {
  font-size: 0.76rem;
  font-weight: 500;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 1;
}
.gallery-size {
  font-size: 0.7rem;
  color: var(--text-muted);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.result-card-actions {
  display: flex;
  gap: 4px;
}
.result-card-actions .btn {
  flex: 1;
  padding: 4px 5px;
  font-size: 0.73rem;
}

.btn-remove {
  position: absolute;
  top: 7px;
  right: 7px;
  background: rgba(15, 23, 42, 0.58);
  backdrop-filter: blur(6px);
  color: #fff;
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 50%;
  width: 24px;
  height: 24px;
  font-size: 0.72rem;
  line-height: 1;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transform: scale(0.92);
  transition: opacity 0.15s ease, transform 0.15s ease, background 0.15s ease, border-color 0.15s ease;
}
.gallery-item:hover .btn-remove,
.btn-remove:focus-visible {
  opacity: 1;
  transform: scale(1);
}
.btn-remove:hover {
  background: var(--danger);
  border-color: var(--danger);
}
@media (hover: none) {
  .btn-remove { opacity: 1; transform: scale(1); }
}

.gallery-item.error {
  border-color: rgba(220, 38, 38, 0.25);
}
.gallery-item.retrying {
  border-color: rgba(37, 99, 235, 0.25);
}
.error-placeholder,
.retrying-placeholder {
  aspect-ratio: 1;
  padding: 14px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: var(--danger-soft);
  text-align: center;
}
.retrying-placeholder {
  background: var(--info-soft);
}
.error-icon,
.retrying-icon {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: var(--danger);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 0.95rem;
  flex-shrink: 0;
}
.retrying-icon {
  background: var(--info);
}
.error-msg,
.retrying-msg {
  font-size: 0.72rem;
  color: var(--danger);
  word-break: break-word;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.retrying-msg {
  color: var(--info);
}

.download-notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
  padding: 9px 12px;
  border-radius: var(--radius-sm);
  font-size: 0.8rem;
  line-height: 1.45;
}
.download-notice.warning {
  background: var(--warning-soft);
  color: var(--warning);
}
.download-notice.error {
  background: var(--danger-soft);
  color: var(--danger);
}
.download-notice-close {
  border: none;
  background: transparent;
  color: currentColor;
  font-size: 1rem;
  line-height: 1;
  cursor: pointer;
  padding: 2px 4px;
  opacity: 0.75;
}
.download-notice-close:hover {
  opacity: 1;
}

/* Progress */
.progress-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.progress-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 0.88rem;
  font-weight: 600;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}
.progress-percent {
  font-size: 0.74rem;
  font-weight: 650;
  color: var(--accent);
  background: var(--accent-soft);
  padding: 2px 8px;
  border-radius: var(--radius-pill);
}
.progress-bar {
  height: 8px;
  background: var(--bg-muted);
  border-radius: var(--radius-pill);
  overflow: hidden;
}
.progress-fill {
  height: 100%;
  background: linear-gradient(90deg, var(--accent) 0%, #818cf8 100%);
  border-radius: var(--radius-pill);
  transition: width 0.28s ease;
}

/* Toggle & hints */
.form-toggle { margin-top: 6px; }
.toggle-label {
  display: flex !important;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-size: 0.83rem;
  font-weight: 500;
  color: var(--text-primary);
}
.toggle-label input[type="checkbox"] {
  width: 15px;
  height: 15px;
  accent-color: var(--accent);
  cursor: pointer;
}
.form-hint {
  display: block;
  font-size: 0.72rem;
  color: var(--text-muted);
  margin-top: 5px;
  line-height: 1.45;
}
.help-tip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--bg-muted);
  color: var(--text-muted);
  border: 1px solid var(--border-default);
  font-size: 0.68rem;
  font-weight: 650;
  cursor: help;
  flex-shrink: 0;
  position: relative;
}
.help-tip:hover {
  background: var(--accent-soft);
  color: var(--accent);
  border-color: var(--accent);
}
.help-tip:hover::after {
  content: attr(title);
  position: absolute;
  bottom: calc(100% + 8px);
  left: 50%;
  transform: translateX(-50%);
  background: #111827;
  color: #f8fafc;
  padding: 7px 10px;
  border-radius: 8px;
  font-size: 0.72rem;
  font-weight: 400;
  white-space: pre-line;
  width: max-content;
  max-width: 280px;
  line-height: 1.45;
  box-shadow: var(--shadow-md);
  pointer-events: none;
  z-index: 100;
}
.help-tip.help-tip-right:hover::after {
  left: auto;
  right: 0;
  transform: none;
}

/* Request logs */
.log-wrap {
  flex-shrink: 0;
  width: 100%;
  max-width: 1480px;
  margin: 0 auto;
  padding: 0 24px 12px;
}
.log-panel {
  padding: 0;
  overflow: hidden;
}
.log-bar-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.log-bar-trigger {
  flex: 1;
  min-width: 0;
  padding: 10px 16px;
  border: none;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  cursor: pointer;
  transition: background 0.15s ease;
}
.log-bar-head:has(.log-clear-btn) .log-bar-trigger {
  padding-right: 10px;
}
.log-bar-trigger:hover:not(:disabled) {
  background: var(--bg-subtle);
}
.log-bar-trigger:disabled {
  cursor: default;
  opacity: 1;
}
.log-empty-hint {
  font-size: 0.76rem;
  color: var(--text-muted);
  font-weight: 400;
}
.log-bar-left,
.log-bar-stats,
.log-bar-expand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.log-bar-title {
  font-size: 0.86rem;
  font-weight: 650;
}
.log-bar-expand {
  font-size: 0.74rem;
  color: var(--text-muted);
}
.log-clear-btn {
  margin-right: 14px;
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: var(--danger-soft);
  color: var(--danger);
  font: inherit;
  font-size: 0.72rem;
  font-weight: 550;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}
.log-clear-btn:hover:not(:disabled) {
  background: var(--danger);
  color: #fff;
}
.log-clear-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.log-chevron {
  transition: transform 0.18s ease;
}
.log-chevron.open {
  transform: rotate(180deg);
}
.log-table-wrap {
  max-height: 210px;
  overflow-x: auto;
  overflow-y: auto;
  border-top: 1px solid var(--border-subtle);
}
.log-table th {
  position: sticky;
  top: 0;
  z-index: 1;
}
.log-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.81rem;
}
.log-table th {
  text-align: left;
  padding: 10px 14px;
  background: var(--bg-subtle);
  color: var(--text-muted);
  font-size: 0.74rem;
  font-weight: 600;
  border-bottom: 1px solid var(--border-subtle);
  white-space: nowrap;
}
.log-table td {
  padding: 10px 14px;
  border-bottom: 1px solid var(--border-subtle);
  color: var(--text-secondary);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.log-table tbody tr:last-child td { border-bottom: none; }
.log-table tbody tr:hover td { background: var(--bg-subtle); }
.log-table th:nth-child(n+2),
.log-table td:nth-child(n+2) { width: 1%; }
.log-name {
  color: var(--text-primary) !important;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 260px;
}
.log-table .log-status-col { text-align: center; }
.log-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: var(--radius-pill);
  font-size: 0.72rem;
  font-weight: 600;
  white-space: nowrap;
}
.log-badge::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.log-badge.status-processing { background: var(--info-soft); color: var(--info); }
.log-badge.status-retrying { background: var(--warning-soft); color: var(--warning); }
.log-badge.status-success { background: var(--success-soft); color: var(--success); }
.log-badge.status-failed { background: var(--danger-soft); color: var(--danger); }
.log-badge.status-avg { background: var(--bg-muted); color: var(--text-secondary); }
.log-badge.status-avg::before { display: none; }
.log-error {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 280px;
  color: var(--danger) !important;
  font-size: 0.76rem;
}

/* Global drag-and-drop overlay */
.global-drop-overlay {
  position: fixed;
  inset: 0;
  z-index: 900;
  pointer-events: none;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(15, 23, 42, 0.36);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
}
.global-drop-card {
  width: min(92vw, 440px);
  padding: 36px 28px;
  border-radius: 18px;
  background: var(--bg-surface);
  border: 2px dashed var(--accent);
  box-shadow: var(--shadow-modal);
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}
.global-drop-icon {
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: var(--accent-soft);
  color: var(--accent);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 4px;
}
.global-drop-title {
  font-size: 1rem;
  font-weight: 650;
  color: var(--text-primary);
}
.global-drop-sub {
  font-size: 0.8rem;
  color: var(--text-muted);
}

/* Lightbox modal */
.lightbox-overlay {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(9, 11, 16, 0.76);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}
.lightbox-dialog {
  width: min(94vw, 1120px);
  max-height: 92vh;
  display: flex;
  flex-direction: column;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 16px;
  overflow: hidden;
  box-shadow: var(--shadow-modal);
}
.lightbox-topbar {
  padding: 12px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid var(--border-subtle);
  flex-wrap: wrap;
}
.lightbox-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
}
.lightbox-meta .btn {
  white-space: nowrap;
  flex-shrink: 0;
}
.lightbox-compare-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  flex-wrap: wrap;
}
.lightbox-body {
  position: relative;
  background: var(--bg-canvas);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px 52px;
  overflow: auto;
  min-height: 260px;
  flex: 1;
}
.lightbox-body.is-zoom-stage {
  overflow: hidden;
  user-select: none;
}
.lightbox-single-wrap {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  touch-action: none;
}
.lightbox-zoom-img {
  cursor: zoom-in;
  transform-origin: center center;
  will-change: transform;
}
.lightbox-body.is-zoomed .lightbox-zoom-img {
  cursor: grab;
}
.lightbox-body.is-dragging .lightbox-zoom-img {
  cursor: grabbing;
}
.lightbox-zoom-pill {
  position: absolute;
  right: 14px;
  bottom: 12px;
  z-index: 4;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: var(--radius-pill);
  background: rgba(15, 23, 42, 0.72);
  color: #f8fafc;
  font: inherit;
  font-size: 0.72rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  padding: 4px 10px;
  cursor: pointer;
  backdrop-filter: blur(6px);
  transition: background 0.14s ease, transform 0.14s ease;
}
.lightbox-zoom-pill:hover {
  background: var(--accent);
  border-color: var(--accent);
}
.lightbox-body img {
  max-width: 100%;
  max-height: 70vh;
  border-radius: 8px;
  object-fit: contain;
  display: block;
}
.compare-grid {
  width: 100%;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
  align-items: center;
}
.compare-pane {
  position: relative;
  margin: 0;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  padding: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 220px;
}
.compare-pane img {
  max-height: 66vh;
}
.compare-tag {
  position: absolute;
  top: 10px;
  left: 10px;
  padding: 3px 9px;
  border-radius: var(--radius-pill);
  background: rgba(15, 23, 42, 0.72);
  color: #f8fafc;
  font-size: 0.7rem;
  font-weight: 600;
  z-index: 2;
}
.compare-tag-result {
  background: var(--accent);
}
.lightbox-nav {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 38px;
  height: 38px;
  border-radius: 50%;
  border: 1px solid var(--border-default);
  background: var(--bg-surface);
  color: var(--text-primary);
  font-size: 1.5rem;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: var(--shadow-sm);
  z-index: 3;
  transition: background 0.14s ease, color 0.14s ease, transform 0.14s ease;
}
.lightbox-nav:hover {
  background: var(--accent);
  color: #fff;
  border-color: var(--accent);
}
.lightbox-prev { left: 10px; }
.lightbox-next { right: 10px; }
.lightbox-params-bar {
  padding: 7px 16px;
  display: flex;
  align-items: center;
  gap: 10px;
  background: var(--bg-subtle);
  border-top: 1px solid var(--border-subtle);
  flex-wrap: wrap;
}
.lightbox-param-tags {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.lightbox-param-pill {
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  color: var(--text-secondary, var(--text-primary));
  font-size: 0.72rem;
  font-weight: 500;
}
.lightbox-prompt-bar {
  padding: 8px 16px;
  display: flex;
  align-items: center;
  gap: 10px;
  background: var(--bg-subtle);
  border-top: 1px solid var(--border-subtle);
}
.lightbox-prompt-label {
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--text-muted);
  flex-shrink: 0;
}
.lightbox-prompt-text {
  font-size: 0.8rem;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}
.lightbox-copy-btn {
  flex-shrink: 0;
  padding: 4px 10px;
  font-size: 0.72rem;
}
.lightbox-footer {
  padding: 10px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-top: 1px solid var(--border-subtle);
  flex-wrap: wrap;
}
.lightbox-title {
  font-size: 0.86rem;
  font-weight: 600;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.lightbox-hint {
  font-size: 0.75rem;
  color: var(--text-muted);
}
.lightbox-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  flex-shrink: 0;
}
.lightbox-action-divider {
  width: 1px;
  height: 20px;
  margin: 0 6px;
  background: var(--border-strong);
  opacity: 0.65;
  flex-shrink: 0;
}
@media (max-width: 720px) {
  .lightbox-meta { flex-wrap: wrap; }
  .lightbox-body { padding: 12px; }
  .compare-grid { grid-template-columns: 1fr; }
}

/* Upload loading, queue reorder, per-image prompt & multi-ref batch mode */
.upload-zone.loading {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.upload-loading-text {
  color: var(--accent) !important;
  font-weight: 600;
}
.gallery-header-left {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
}
.batch-mode-switch {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  gap: 2px;
  border-radius: 7px;
  background: var(--bg-muted);
  border: 1px solid var(--border-subtle);
}
.batch-mode-btn {
  padding: 3px 8px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.72rem;
  font-weight: 550;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}
.batch-mode-btn:hover:not(:disabled) { color: var(--text-primary); }
.batch-mode-btn.active {
  background: var(--bg-surface);
  color: var(--accent);
  box-shadow: var(--shadow-xs);
}
.batch-mode-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.gallery-sort-hint {
  font-size: 0.72rem;
  color: var(--text-muted);
}
.gallery-item.is-draggable {
  cursor: grab;
}
.gallery-item.is-dragging {
  opacity: 0.45;
  cursor: grabbing;
}
.gallery-item.is-drag-over {
  border-color: var(--accent) !important;
  box-shadow: 0 0 0 2px var(--accent-ring);
}
.thumb-order-badge {
  position: absolute;
  top: 6px;
  left: 6px;
  padding: 2px 6px;
  border-radius: var(--radius-pill);
  background: rgba(79, 70, 229, 0.88);
  color: #fff;
  font-size: 0.65rem;
  font-weight: 650;
  pointer-events: none;
  z-index: 2;
}
.thumb-prompt-badge {
  position: absolute;
  bottom: 6px;
  left: 6px;
  padding: 2px 6px;
  border-radius: var(--radius-pill);
  background: rgba(79, 70, 229, 0.88);
  color: #fff;
  font-size: 0.64rem;
  font-weight: 600;
  pointer-events: none;
  z-index: 2;
}
.btn-card-prompt {
  position: absolute;
  top: 7px;
  right: 36px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(15, 23, 42, 0.58);
  backdrop-filter: blur(6px);
  color: #fff;
  font: inherit;
  font-size: 0.66rem;
  font-weight: 650;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transform: scale(0.92);
  transition: opacity 0.15s ease, transform 0.15s ease, background 0.15s ease, border-color 0.15s ease;
  z-index: 3;
}
.gallery-item:hover .btn-card-prompt,
.btn-card-prompt.active,
.btn-card-prompt:focus-visible {
  opacity: 1;
  transform: scale(1);
}
.btn-card-prompt.active {
  background: var(--accent);
  border-color: var(--accent);
}
.btn-card-prompt:hover {
  background: var(--accent-hover);
  border-color: var(--accent-hover);
  transform: scale(1.06);
}
.thumb-mask-badge {
  position: absolute;
  bottom: 6px;
  right: 6px;
  padding: 2px 7px;
  border: 0;
  border-radius: var(--radius-pill);
  background: rgba(239, 68, 68, 0.92);
  color: #fff;
  font-size: 0.64rem;
  font-weight: 600;
  cursor: pointer;
  pointer-events: auto;
  z-index: 3;
  transition: background 0.15s ease, transform 0.15s ease;
}
.thumb-mask-badge:hover:not(:disabled) {
  background: #dc2626;
  transform: scale(1.04);
}
.thumb-mask-badge:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.btn-card-mask {
  position: absolute;
  top: 7px;
  right: 65px;
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.25);
  background: rgba(24, 24, 27, 0.72);
  color: #fff;
  font-size: 0.68rem;
  font-weight: 650;
  line-height: 1;
  cursor: pointer;
  opacity: 0;
  transform: scale(0.92);
  transition: opacity 0.15s ease, transform 0.15s ease, background 0.15s ease, border-color 0.15s ease;
  z-index: 3;
}
.gallery-item:hover .btn-card-mask,
.btn-card-mask:focus-visible {
  opacity: 1;
  transform: scale(1);
}
.btn-card-mask.active {
  background: #ef4444;
  border-color: #ef4444;
}
.btn-card-mask:hover:not(:disabled) {
  background: #dc2626;
  border-color: #dc2626;
  transform: scale(1.06);
}
.btn-card-mask:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* Download output options popover */
.download-options-wrap {
  position: relative;
}
.btn-download-opts {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.btn-download-opts.active {
  border-color: var(--accent);
  color: var(--accent);
}
.download-opts-badge {
  font-size: 0.68rem;
  padding: 0 5px;
  border-radius: var(--radius-pill);
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}
.download-options-popover {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  width: 296px;
  max-height: 75vh;
  overflow-y: auto;
  padding: 13px 14px;
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  border: 1px solid var(--border-default);
  box-shadow: var(--shadow-modal);
  z-index: 220;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.download-options-popover.is-up {
  top: auto;
  bottom: calc(100% + 8px);
}
.dl-label-hint {
  font-weight: 450;
  color: var(--text-muted);
  font-size: 0.68rem;
}
.dl-segmented {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  padding: 3px;
  border-radius: 8px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
}
.dl-segmented.dl-segmented-2 {
  grid-template-columns: repeat(2, 1fr);
}
.dl-segmented button {
  padding: 4px 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.72rem;
  font-weight: 550;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}
.dl-segmented button.active {
  background: var(--bg-surface);
  color: var(--accent);
  font-weight: 650;
  box-shadow: var(--shadow-xs);
}
.dl-size-custom-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.74rem;
  color: var(--text-secondary);
}
.dl-size-custom-row input {
  width: 78px !important;
  flex: 1;
  min-width: 0;
  padding: 5px 8px;
  text-align: center;
}
.dl-checkbox-row {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding-top: 8px;
  border-top: 1px solid var(--border-subtle);
  font-size: 0.72rem;
  color: var(--text-secondary);
  line-height: 1.4;
  cursor: pointer;
}
.dl-checkbox-row input[type='checkbox'] {
  margin-top: 2px;
  width: 14px;
  height: 14px;
  accent-color: var(--accent);
  flex-shrink: 0;
  cursor: pointer;
}
.dl-checkbox-row code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.69rem;
  padding: 0 3px;
  border-radius: 4px;
  background: var(--bg-subtle);
  color: var(--text-primary);
}
.dl-opt-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.84rem;
  color: var(--text-primary);
}
.dl-opt-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.dl-opt-row label {
  font-size: 0.74rem;
  font-weight: 550;
  color: var(--text-secondary);
}
.dl-opt-row select,
.dl-opt-row input {
  width: 100%;
  padding: 6px 9px;
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.78rem;
}
.dl-opt-row select:focus,
.dl-opt-row input:focus {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-ring);
}
.dl-quality-chips {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 5px;
}
.dl-quality-chip {
  padding: 4px 0;
  border-radius: 6px;
  border: 1px solid var(--border-default);
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.73rem;
  font-weight: 550;
  cursor: pointer;
}
.dl-quality-chip.active {
  background: var(--accent-soft);
  border-color: var(--accent);
  color: var(--accent);
  font-weight: 650;
}
.dl-opt-hint {
  font-size: 0.69rem;
  color: var(--text-muted);
}
.dl-opt-preview {
  font-size: 0.71rem;
  color: var(--text-secondary);
  background: var(--bg-subtle);
  padding: 4px 7px;
  border-radius: 6px;
  border: 1px dashed var(--border-default);
  word-break: break-all;
}

/* Failure diagnosis summary bar & card badges */
.failure-diagnosis-bar {
  margin-bottom: 10px;
  padding: 8px 12px;
  border-radius: var(--radius-sm);
  background: var(--danger-soft);
  border: 1px solid rgba(220, 38, 38, 0.18);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 14px;
  flex-wrap: wrap;
  flex-shrink: 0;
}
.failure-diag-tags {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.failure-diag-title {
  font-size: 0.74rem;
  font-weight: 650;
  color: var(--danger);
}
.failure-diag-chip,
.error-diag-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: var(--radius-pill);
  font-size: 0.69rem;
  font-weight: 600;
  background: var(--bg-surface);
  color: var(--danger);
  border: 1px solid rgba(220, 38, 38, 0.22);
}
.failure-diag-chip.diag-rate_limit,
.error-diag-badge.diag-rate_limit,
.failure-diag-chip.diag-timeout,
.error-diag-badge.diag-timeout,
.failure-diag-chip.diag-gateway,
.error-diag-badge.diag-gateway {
  color: var(--warning);
  border-color: rgba(217, 119, 6, 0.3);
}
.failure-diag-chip.diag-cancelled,
.error-diag-badge.diag-cancelled {
  color: var(--text-secondary);
  border-color: var(--border-default);
}
.failure-diag-hint {
  font-size: 0.74rem;
  color: var(--text-secondary);
}
.error-diag-badge {
  margin-bottom: 6px;
}

/* Before/After slider compare in Lightbox */
.compare-slider-stage {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  max-width: 100%;
  max-height: 70vh;
  border-radius: 8px;
  overflow: hidden;
  cursor: ew-resize;
  user-select: none;
  touch-action: none;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
}
.compare-slider-stage .slider-img-result {
  display: block;
  max-width: 100%;
  max-height: 70vh;
  object-fit: contain;
  pointer-events: none;
}
.slider-source-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.slider-source-layer .slider-img-source {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}
.compare-tag-right {
  left: auto;
  right: 10px;
}
.slider-divider {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  margin-left: -1px;
  background: #fff;
  box-shadow: 0 0 8px rgba(0, 0, 0, 0.45);
  pointer-events: none;
  z-index: 3;
}
.slider-handle {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: var(--accent);
  color: #fff;
  border: 2px solid #fff;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.32);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 0.85rem;
  font-weight: 700;
}

/* Responsive */
@media (max-width: 900px) {
  .main { flex-direction: column; align-items: stretch; padding: 14px; }
  .sidebar { width: 100%; }
  .gallery-item { flex: 0 0 148px; width: 148px; }
  .input-panel .gallery-thumb-wrap,
  .results-panel:not(.is-generate) .gallery-thumb-wrap,
  .results-panel:not(.is-generate) .error-placeholder,
  .results-panel:not(.is-generate) .retrying-placeholder { aspect-ratio: 1; height: auto; }
  .gallery-arrow { top: 74px; }
  .workspace-stage,
  .workspace-stage.is-generate { min-height: auto; height: auto; }
  .input-panel-collapse { height: auto; }
  .input-panel { height: auto; min-height: auto; }
  .input-panel .upload-zone:not(.compact) { flex: none; }
  .results-panel { flex: none; min-height: auto; }
  .results-panel.is-generate { height: auto; min-height: auto; }
  .results-panel.is-generate .gallery-scroll { overflow: visible; padding-right: 0; }
  .results-panel.is-generate .gallery { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
  .results-empty { flex: none; min-height: 120px; }
  .upload-zone.compact .upload-hint { display: none; }
  .header-inner { padding: 10px 14px; gap: 10px; flex-wrap: wrap; }
  .subtitle { display: none; }
  .brand { flex: 1; }
  .header-mode-switch { order: 3; width: 100%; }
  .header-mode-option { flex: 1; justify-content: center; }
  .btn-large { padding: 0 13px; font-size: 0.8rem; }
  .btn-header-start { min-width: 152px; }
  .log-wrap { padding: 0 14px 12px; }
}
@keyframes mode-soft-fade {
  from { opacity: 0.15; }
  to { opacity: 1; }
}
.mode-soft-fade {
  animation: mode-soft-fade 0.22s ease both;
}
@media (prefers-reduced-motion: reduce) {
  .input-collapse-enter-active,
  .input-collapse-leave-active {
    transition-duration: 0.01ms !important;
  }
  .mode-soft-fade {
    animation-duration: 0.01ms !important;
  }
}
</style>
