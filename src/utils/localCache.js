export const CACHE_ENABLED_KEY = 'image-processor-local-cache-enabled'
import { t } from '../i18n/index.js'

export const DEFAULT_WORKSPACE_ID = 'default'
export const DEFAULT_WORKSPACE_NAME = '默认工作区'
export const WORKSPACES_STORAGE_KEY = 'image-processor-workspaces'
export const ACTIVE_WORKSPACE_STORAGE_KEY = 'image-processor-active-workspace'
export const WORKSPACE_SNAPSHOT_FIELDS = [
  'inputs',
  'results-edit',
  'results-generate',
  'logs',
  'prompt-history',
  'prompt-drafts',
  'active-run',
]
const LEGACY_SNAPSHOT_FIELDS = ['inputs', 'results-edit', 'results-generate', 'logs', 'prompt-history', 'active-run']
const DB_NAME = 'image-processor-local-cache'
const STORE_NAME = 'snapshots'
const BLOB_STORE_NAME = 'blobs'
const DB_VERSION = 2

export function workspaceEntryKey(workspaceId, field) {
  return `ws:${workspaceId}:${field}`
}

export function workspaceBlobPrefix(workspaceId) {
  return `ws:${workspaceId}:`
}

export function normalizeWorkspacesState(rawList, rawActiveId) {
  const seen = new Set()
  const workspaces = []
  if (Array.isArray(rawList)) {
    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue
      const id = String(item.id || '').trim()
      const name = String(item.name || '').trim()
      if (!id || !name || seen.has(id)) continue
      seen.add(id)
      workspaces.push({
        id,
        name: name.slice(0, 24),
        createdAt: typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : Date.now(),
      })
    }
  }
  if (!workspaces.length) {
    workspaces.push({
      id: DEFAULT_WORKSPACE_ID,
      name: DEFAULT_WORKSPACE_NAME,
      createdAt: Date.now(),
    })
  }
  const activeId = String(rawActiveId || '').trim()
  const activeWorkspaceId = workspaces.some(ws => ws.id === activeId)
    ? activeId
    : workspaces[0].id
  return { workspaces, activeWorkspaceId }
}

export function loadWorkspacesState() {
  try {
    if (typeof localStorage === 'undefined') {
      return normalizeWorkspacesState(null, '')
    }
    const rawList = localStorage.getItem(WORKSPACES_STORAGE_KEY)
    const rawActiveId = localStorage.getItem(ACTIVE_WORKSPACE_STORAGE_KEY) || ''
    const parsedList = rawList ? JSON.parse(rawList) : null
    return normalizeWorkspacesState(parsedList, rawActiveId)
  } catch {
    return normalizeWorkspacesState(null, '')
  }
}

export function saveWorkspacesState(workspaces, activeWorkspaceId) {
  try {
    if (typeof localStorage === 'undefined') return
    const normalized = normalizeWorkspacesState(workspaces, activeWorkspaceId)
    localStorage.setItem(WORKSPACES_STORAGE_KEY, JSON.stringify(normalized.workspaces))
    localStorage.setItem(ACTIVE_WORKSPACE_STORAGE_KEY, normalized.activeWorkspaceId)
  } catch { /* ignore */ }
}

export function isLocalCacheEnabled() {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(CACHE_ENABLED_KEY) === '1'
  } catch {
    return false
  }
}

export function setLocalCacheEnabled(enabled) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CACHE_ENABLED_KEY, enabled ? '1' : '0')
    }
  } catch { /* ignore */ }
}

function serializeTask(task, options = {}) {
  if (!task || typeof task !== 'object') return null
  const omitBase64 = Boolean(options.omitBase64)
  const serialized = {
    id: task.id,
    imageId: task.imageId || task.id,
    name: task.name,
    mode: task.mode || 'edit',
    size: task.size || 0,
    width: task.width || 0,
    height: task.height || 0,
    compressed: Boolean(task.compressed),
    mimeType: task.mimeType || '',
    base64: omitBase64 ? '' : (task.base64 || ''),
    customPrompt: task.customPrompt || '',
    systemPrompt: task.systemPrompt || '',
    userPrompt: task.userPrompt || '',
    generationSize: task.generationSize || '',
    imageOptions: task.imageOptions ? { ...task.imageOptions } : undefined,
    ...(task.providerId ? { providerId: task.providerId } : {}),
    ...(task.model ? { model: task.model } : {}),
    ...(task.modelName ? { modelName: task.modelName } : {}),
    ...(task.apiMode ? { apiMode: task.apiMode } : {}),
    ...(task.paramSnapshot && typeof task.paramSnapshot === 'object'
      ? { paramSnapshot: { ...task.paramSnapshot } }
      : {}),
  }
  if (task.blobKey) serialized.blobKey = task.blobKey
  if (Array.isArray(task.referenceImages) && task.referenceImages.length) {
    serialized.referenceImages = task.referenceImages.map(ref => ({
      id: ref.id,
      name: ref.name || '',
      mimeType: ref.mimeType || 'image/png',
      size: ref.size || 0,
      blobKey: ref.blobKey || (ref.id ? `input:${ref.id}` : ''),
      base64: omitBase64 ? '' : (ref.base64 || ''),
    }))
  }
  return serialized
}

export function serializeImages(images) {
  if (!Array.isArray(images)) return []
  return images.map(img => ({
    id: img.id,
    name: img.name,
    size: img.size || 0,
    width: img.width || 0,
    height: img.height || 0,
    compressed: Boolean(img.compressed),
    mimeType: img.mimeType || 'image/png',
    customPrompt: img.customPrompt || '',
    base64: img.base64 || '',
  }))
}

export function serializeImagesAsBlobRefs(images, options = {}) {
  if (!Array.isArray(images)) return { records: [], blobEntries: [] }
  const prefix = options?.workspaceId ? workspaceBlobPrefix(options.workspaceId) : ''
  const records = []
  const blobEntries = []
  for (const img of images) {
    if (!img || !img.id) continue
    const blobKey = `${prefix}input:${img.id}`
    const mimeType = img.mimeType || 'image/png'
    const maskBlobKey = img.maskBlob ? `${prefix}mask:${img.id}` : ''
    records.push({
      id: img.id,
      name: img.name,
      size: img.size || 0,
      width: img.width || 0,
      height: img.height || 0,
      compressed: Boolean(img.compressed),
      mimeType,
      customPrompt: img.customPrompt || '',
      blobKey,
      ...(maskBlobKey ? { maskBlobKey, maskKeepRatio: img.maskKeepRatio !== false } : {}),
    })
    if (img.blob || img.base64) {
      blobEntries.push({
        key: blobKey,
        blob: img.blob || null,
        base64: img.base64 || '',
        mimeType,
      })
    }
    if (maskBlobKey) {
      blobEntries.push({
        key: maskBlobKey,
        blob: img.maskBlob,
        base64: '',
        mimeType: 'image/png',
      })
    }
  }
  return { records, blobEntries }
}

export function deserializeImages(list, createPreviewUrl) {
  if (!Array.isArray(list)) return []
  return list
    .filter(img => img && img.id && (img.base64 || img.blob))
    .map(img => {
      const mimeType = img.mimeType || 'image/png'
      let previewUrl = ''
      if (typeof createPreviewUrl === 'function') {
        try {
          previewUrl = createPreviewUrl(img.base64, mimeType, img.blob) || ''
        } catch {
          previewUrl = ''
        }
      }
      if (!previewUrl && img.base64) {
        previewUrl = `data:${mimeType};base64,${img.base64}`
      }
      return {
        ...img,
        mimeType,
        customPrompt: img.customPrompt || '',
        previewUrl,
        dataUrl: previewUrl,
      }
    })
}

export function serializeResults(results) {
  if (!Array.isArray(results)) return []
  return results.map(r => ({
    id: r.id,
    imageId: r.imageId || r.id,
    name: r.name || '',
    success: Boolean(r.success),
    base64: r.base64 || '',
    url: r.url || '',
    mimeType: r.mimeType || '',
    sizeBytes: r.sizeBytes || 0,
    durationMs: typeof r.durationMs === 'number' ? r.durationMs : null,
    error: r.error || '',
    statusCode: r.statusCode ?? null,
    text: r.text || '',
    cancelled: Boolean(r.cancelled),
    retrying: Boolean(r.retrying),
    task: serializeTask(r.task),
  }))
}

export function serializeResultsAsBlobRefs(results, inputIdSet = new Set(), options = {}) {
  if (!Array.isArray(results)) return { records: [], blobEntries: [] }
  const prefix = options?.workspaceId ? workspaceBlobPrefix(options.workspaceId) : ''
  const records = []
  const blobEntries = []
  for (const r of results) {
    if (!r || !r.id) continue
    const resultBlobKey = (r.success && (r.blob || r.base64)) ? `${prefix}result:${r.id}` : ''
    if (resultBlobKey) {
      blobEntries.push({
        key: resultBlobKey,
        blob: r.blob || null,
        base64: r.base64 || '',
        mimeType: r.mimeType || 'image/png',
      })
    }

    let taskRecord = null
    if (r.task) {
      const taskCopy = { ...r.task }
      if (taskCopy.mode === 'edit') {
        if (Array.isArray(taskCopy.referenceImages) && taskCopy.referenceImages.length) {
          taskCopy.referenceImages = taskCopy.referenceImages.map((ref, idx) => {
            const refKey = inputIdSet.has(ref.id) ? `${prefix}input:${ref.id}` : `${prefix}ref:${r.id}:${ref.id || idx}`
            if (!inputIdSet.has(ref.id) && (ref.blob || ref.base64)) {
              blobEntries.push({
                key: refKey,
                blob: ref.blob || null,
                base64: ref.base64 || '',
                mimeType: ref.mimeType || 'image/png',
              })
            }
            return { ...ref, blobKey: refKey }
          })
        } else if (taskCopy.blob || taskCopy.base64) {
          const srcId = taskCopy.imageId || taskCopy.id
          const srcKey = inputIdSet.has(srcId) ? `${prefix}input:${srcId}` : `${prefix}task:${r.id}`
          taskCopy.blobKey = srcKey
          if (!inputIdSet.has(srcId)) {
            blobEntries.push({
              key: srcKey,
              blob: taskCopy.blob || null,
              base64: taskCopy.base64 || '',
              mimeType: taskCopy.mimeType || 'image/png',
            })
          }
        }
      }
      taskRecord = serializeTask(taskCopy, { omitBase64: true })
    }

    records.push({
      id: r.id,
      imageId: r.imageId || r.id,
      name: r.name || '',
      success: Boolean(r.success),
      blobKey: resultBlobKey,
      url: r.url || '',
      mimeType: r.mimeType || '',
      sizeBytes: r.sizeBytes || 0,
      durationMs: typeof r.durationMs === 'number' ? r.durationMs : null,
      error: r.error || '',
      statusCode: r.statusCode ?? null,
      text: r.text || '',
      cancelled: Boolean(r.cancelled),
      retrying: Boolean(r.retrying),
      task: taskRecord,
    })
  }
  return { records, blobEntries }
}

export function collectReferencedBlobKeys(entries = {}, options = {}) {
  const prefix = options?.workspaceId ? workspaceBlobPrefix(options.workspaceId) : ''
  const keys = new Set()
  const inputs = Array.isArray(entries.inputs) ? entries.inputs : []
  for (const img of inputs) {
    if (img?.blobKey) keys.add(img.blobKey)
    if (img?.maskBlobKey) keys.add(img.maskBlobKey)
  }
  const allResults = [
    ...(Array.isArray(entries['results-edit']) ? entries['results-edit'] : []),
    ...(Array.isArray(entries['results-generate']) ? entries['results-generate'] : []),
  ]
  for (const r of allResults) {
    if (r?.blobKey) keys.add(r.blobKey)
    if (r?.task?.blobKey) keys.add(r.task.blobKey)
    if (Array.isArray(r?.task?.referenceImages)) {
      for (const ref of r.task.referenceImages) {
        if (ref?.blobKey) keys.add(ref.blobKey)
      }
    }
  }
  if (Array.isArray(entries['active-run']?.tasks)) {
    for (const t of entries['active-run'].tasks) {
      if (t?.blobKey) keys.add(t.blobKey)
      if (t?.imageId) keys.add(`${prefix}input:${t.imageId}`)
      if (Array.isArray(t?.referenceImages)) {
        for (const ref of t.referenceImages) {
          if (ref?.blobKey) keys.add(ref.blobKey)
          if (ref?.id) keys.add(`${prefix}input:${ref.id}`)
        }
      }
    }
  }
  return keys
}

export function deserializeResults(list, hydrateMedia) {
  if (!Array.isArray(list)) return []
  return list
    .filter(item => item && item.id)
    .map(item => {
      const base = item.retrying
        ? {
            ...item,
            retrying: false,
            success: false,
            error: t('cache.interruptedRetryable'),
          }
        : { ...item }
      return typeof hydrateMedia === 'function' ? hydrateMedia(base) : base
    })
}

export function recoverInterruptedLogs(logs) {
  if (!Array.isArray(logs)) return []
  const now = Date.now()
  return logs.map(log => {
    if (log && (log.status === 'processing' || log.status === 'retrying')) {
      const endTime = log.endTime ?? now
      return {
        ...log,
        status: 'failed',
        error: t('cache.interruptedLog'),
        endTime,
        durationMs: typeof log.durationMs === 'number'
          ? log.durationMs
          : Math.max(0, endTime - (log.startTime || endTime)),
      }
    }
    return { ...log }
  })
}

export function mergeInterruptedRun(activeRun, resultsByMode, restoredInputs = []) {
  if (!activeRun || !Array.isArray(activeRun.tasks) || !activeRun.tasks.length) {
    return { addedCount: 0, mode: null }
  }
  const mode = activeRun.mode === 'generate' ? 'generate' : 'edit'
  const list = resultsByMode?.[mode]
  if (!Array.isArray(list)) return { addedCount: 0, mode }
  const inputById = new Map(
    (Array.isArray(restoredInputs) ? restoredInputs : [])
      .filter(img => img && img.id)
      .map(img => [img.id, img])
  )
  const existingIds = new Set(list.map(item => item.id))
  let addedCount = 0
  for (const rawTask of activeRun.tasks) {
    if (!rawTask || !rawTask.id || existingIds.has(rawTask.id)) continue
    let task = { ...rawTask }
    let sourcePreviewUrl = ''

    if (mode === 'edit' && Array.isArray(rawTask.referenceImages) && rawTask.referenceImages.length) {
      const hydratedRefs = rawTask.referenceImages
        .map(ref => {
          const linked = inputById.get(ref.id)
          if (linked) {
            return {
              ...ref,
              blob: ref.blob || linked.blob || null,
              base64: ref.base64 || linked.base64 || '',
              mimeType: ref.mimeType || linked.mimeType || 'image/png',
              previewUrl: linked.previewUrl || '',
            }
          }
          return ref
        })
        .filter(ref => ref.blob || ref.base64)
      task.referenceImages = hydratedRefs
      sourcePreviewUrl = hydratedRefs[0]?.previewUrl || ''
      const missingRefs = hydratedRefs.length === 0
      list.push({
        id: task.id,
        imageId: task.id,
        task: missingRefs ? null : task,
        ...(sourcePreviewUrl ? { sourcePreviewUrl } : {}),
        name: task.name || task.id,
        success: false,
        retrying: false,
        error: missingRefs ? t('cache.interruptedMissingRefs') : t('cache.interruptedRetryable'),
      })
      existingIds.add(task.id)
      addedCount++
      continue
    }

    const linkedInput = mode === 'edit' ? inputById.get(rawTask.imageId || rawTask.id) : null
    if (linkedInput && !rawTask.base64 && !rawTask.blob) {
      task = {
        ...rawTask,
        blob: linkedInput.blob || null,
        base64: linkedInput.base64 || '',
        mimeType: rawTask.mimeType || linkedInput.mimeType || 'image/png',
        previewUrl: linkedInput.previewUrl || '',
      }
      sourcePreviewUrl = linkedInput.previewUrl || ''
    }
    const missingEditSource = mode === 'edit' && !task.blob && !task.base64
    list.push({
      id: task.id,
      imageId: task.id,
      task: missingEditSource ? null : task,
      ...(sourcePreviewUrl ? { sourcePreviewUrl } : {}),
      name: task.name || task.id,
      success: false,
      retrying: false,
      error: missingEditSource ? t('cache.interruptedMissingSource') : t('cache.interruptedRetryable'),
    })
    existingIds.add(task.id)
    addedCount++
  }
  return { addedCount, mode }
}

function estimateBase64Bytes(b64) {
  if (typeof b64 !== 'string' || !b64.length) return 0
  const padding = b64.endsWith('==') ? 2 : (b64.endsWith('=') ? 1 : 0)
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding)
}

function estimateTextBytes(text) {
  if (typeof text !== 'string' || !text.length) return 0
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length
  }
  return text.length * 2
}

export function estimateSnapshotBytes(snapshot = {}) {
  let total = 0
  const inputs = Array.isArray(snapshot.inputs) ? snapshot.inputs : []
  for (const img of inputs) {
    total += img?.size || img?.blob?.size || estimateBase64Bytes(img?.base64)
  }
  const allResults = [
    ...(Array.isArray(snapshot.resultsEdit) ? snapshot.resultsEdit : []),
    ...(Array.isArray(snapshot.resultsGenerate) ? snapshot.resultsGenerate : []),
  ]
  for (const r of allResults) {
    total += r?.sizeBytes || r?.blob?.size || estimateBase64Bytes(r?.base64)
    total += estimateTextBytes(r?.task?.userPrompt)
  }
  if (Array.isArray(snapshot.logs) && snapshot.logs.length > 0) {
    total += estimateTextBytes(JSON.stringify(snapshot.logs))
  }
  if (Array.isArray(snapshot.promptHistory) && snapshot.promptHistory.length > 0) {
    total += estimateTextBytes(JSON.stringify(snapshot.promptHistory))
  }
  return total
}

let cachedDbPromise = null

function openDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null)
  }
  if (cachedDbPromise) return cachedDbPromise
  cachedDbPromise = new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' })
        }
        if (!db.objectStoreNames.contains(BLOB_STORE_NAME)) {
          db.createObjectStore(BLOB_STORE_NAME, { keyPath: 'key' })
        }
      }
      req.onsuccess = () => {
        const db = req.result
        db.onclose = () => { cachedDbPromise = null }
        db.onversionchange = () => {
          db.close()
          cachedDbPromise = null
        }
        resolve(db)
      }
      req.onerror = () => {
        cachedDbPromise = null
        reject(req.error)
      }
      req.onblocked = () => {
        cachedDbPromise = null
        reject(new Error(t('cache.idbBlocked')))
      }
    } catch (e) {
      cachedDbPromise = null
      reject(e)
    }
  })
  return cachedDbPromise
}

function classifyWriteError(e) {
  const isQuotaExceeded = e?.name === 'QuotaExceededError'
    || /quota/i.test(String(e?.message || ''))
  return {
    ok: false,
    isQuotaExceeded,
    error: e?.message || String(e || t('cache.writeErrorDefault')),
  }
}

export async function checkLocalCacheAvailable() {
  if (typeof indexedDB === 'undefined') {
    return { ok: false, error: t('cache.idbUnsupported') }
  }
  try {
    const db = await openDb()
    if (!db) return { ok: false, error: t('cache.envUnavailable') }
    return { ok: true }
  } catch (e) {
    return {
      ok: false,
      error: e?.name === 'SecurityError'
        ? t('cache.fileProtocolDenied')
        : (e?.message || t('cache.browserDenied')),
    }
  }
}

export async function saveCacheEntry(key, value) {
  try {
    const db = await openDb()
    if (!db) return { ok: false, isQuotaExceeded: false, error: t('cache.envUnsupported') }
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      tx.objectStore(STORE_NAME).put({ key, value, updatedAt: Date.now() })
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error || new Error(t('cache.txAborted')))
    })
    return { ok: true }
  } catch (e) {
    return classifyWriteError(e)
  }
}

export async function saveCacheEntries(entriesMap, blobsMap = null) {
  const snapshotKeys = Object.keys(entriesMap || {})
  const blobKeys = blobsMap ? Object.keys(blobsMap) : []
  if (!snapshotKeys.length && !blobKeys.length) return { ok: true }
  try {
    const db = await openDb()
    if (!db) return { ok: false, isQuotaExceeded: false, error: t('cache.envUnsupported') }
    const storeNames = []
    if (snapshotKeys.length) storeNames.push(STORE_NAME)
    if (blobKeys.length && db.objectStoreNames.contains(BLOB_STORE_NAME)) storeNames.push(BLOB_STORE_NAME)
    if (!storeNames.length) return { ok: true }

    await new Promise((resolve, reject) => {
      const tx = db.transaction(storeNames, 'readwrite')
      const updatedAt = Date.now()
      if (snapshotKeys.length) {
        const snapStore = tx.objectStore(STORE_NAME)
        for (const key of snapshotKeys) {
          snapStore.put({ key, value: entriesMap[key], updatedAt })
        }
      }
      if (blobKeys.length && storeNames.includes(BLOB_STORE_NAME)) {
        const blobStore = tx.objectStore(BLOB_STORE_NAME)
        for (const key of blobKeys) {
          const item = blobsMap[key]
          if (item && item.blob) {
            blobStore.put({
              key,
              blob: item.blob,
              mimeType: item.mimeType || item.blob.type || 'image/png',
              size: item.blob.size || 0,
              updatedAt,
            })
          }
        }
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error || new Error(t('cache.txAborted')))
    })
    return { ok: true }
  } catch (e) {
    return classifyWriteError(e)
  }
}

export async function loadAllCacheEntries() {
  const result = {}
  try {
    const db = await openDb()
    if (!db) return result
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).getAll()
      req.onsuccess = () => {
        for (const row of req.result || []) {
          if (row && row.key) result[row.key] = row.value
        }
        resolve()
      }
      req.onerror = () => reject(req.error)
    })
  } catch { /* ignore */ }
  return result
}

export async function loadAllCacheBlobs() {
  const map = new Map()
  try {
    const db = await openDb()
    if (!db || !db.objectStoreNames.contains(BLOB_STORE_NAME)) return map
    await new Promise((resolve, reject) => {
      const tx = db.transaction(BLOB_STORE_NAME, 'readonly')
      const req = tx.objectStore(BLOB_STORE_NAME).getAll()
      req.onsuccess = () => {
        for (const row of req.result || []) {
          if (row && row.key && row.blob) {
            map.set(row.key, row.blob)
          }
        }
        resolve()
      }
      req.onerror = () => reject(req.error)
    })
  } catch { /* ignore */ }
  return map
}

export async function getExistingBlobKeys() {
  const keys = new Set()
  try {
    const db = await openDb()
    if (!db || !db.objectStoreNames.contains(BLOB_STORE_NAME)) return keys
    await new Promise((resolve, reject) => {
      const tx = db.transaction(BLOB_STORE_NAME, 'readonly')
      const req = tx.objectStore(BLOB_STORE_NAME).getAllKeys()
      req.onsuccess = () => {
        for (const key of req.result || []) keys.add(key)
        resolve()
      }
      req.onerror = () => reject(req.error)
    })
  } catch { /* ignore */ }
  return keys
}

export async function pruneUnusedBlobs(activeKeySet) {
  try {
    const db = await openDb()
    if (!db || !db.objectStoreNames.contains(BLOB_STORE_NAME)) return 0
    const allKeys = await getExistingBlobKeys()
    const stale = []
    for (const key of allKeys) {
      if (!activeKeySet.has(key)) stale.push(key)
    }
    if (!stale.length) return 0
    await new Promise((resolve, reject) => {
      const tx = db.transaction(BLOB_STORE_NAME, 'readwrite')
      const store = tx.objectStore(BLOB_STORE_NAME)
      for (const key of stale) store.delete(key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error || new Error(t('cache.txAborted')))
    })
    return stale.length
  } catch {
    return 0
  }
}

export async function loadWorkspaceCacheEntries(workspaceId, { fallbackLegacy = false } = {}) {
  const entries = {}
  let hasLegacyData = false
  try {
    const db = await openDb()
    if (!db) return { entries, hasLegacyData }
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const store = tx.objectStore(STORE_NAME)
      for (const field of WORKSPACE_SNAPSHOT_FIELDS) {
        const req = store.get(workspaceEntryKey(workspaceId, field))
        req.onsuccess = () => {
          if (req.result && req.result.value !== undefined) {
            entries[field] = req.result.value
          }
        }
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })

    if (fallbackLegacy) {
      const missingFields = LEGACY_SNAPSHOT_FIELDS.filter(field => entries[field] === undefined)
      if (missingFields.length) {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly')
          const store = tx.objectStore(STORE_NAME)
          for (const field of missingFields) {
            const req = store.get(field)
            req.onsuccess = () => {
              if (req.result && req.result.value !== undefined) {
                entries[field] = req.result.value
                hasLegacyData = true
              }
            }
          }
          tx.oncomplete = () => resolve()
          tx.onerror = () => reject(tx.error)
        })
      }
    }
  } catch { /* ignore */ }
  return { entries, hasLegacyData }
}

export async function loadCacheBlobsByKeys(keys) {
  const map = new Map()
  const uniqueKeys = Array.from(new Set(Array.from(keys || []).filter(Boolean)))
  if (!uniqueKeys.length) return map
  try {
    const db = await openDb()
    if (!db || !db.objectStoreNames.contains(BLOB_STORE_NAME)) return map
    await new Promise((resolve, reject) => {
      const tx = db.transaction(BLOB_STORE_NAME, 'readonly')
      const store = tx.objectStore(BLOB_STORE_NAME)
      for (const key of uniqueKeys) {
        const req = store.get(key)
        req.onsuccess = () => {
          if (req.result && req.result.blob) {
            map.set(key, req.result.blob)
          }
        }
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch { /* ignore */ }
  return map
}

export function collectAllEntriesReferencedBlobKeys(allEntries = {}) {
  const keys = new Set()
  const byWorkspace = new Map()
  const legacyBucket = {}

  for (const [key, value] of Object.entries(allEntries || {})) {
    if (key.startsWith('ws:')) {
      const rest = key.slice(3)
      const sep = rest.indexOf(':')
      if (sep <= 0) continue
      const wsId = rest.slice(0, sep)
      const field = rest.slice(sep + 1)
      if (!byWorkspace.has(wsId)) byWorkspace.set(wsId, {})
      byWorkspace.get(wsId)[field] = value
    } else if (LEGACY_SNAPSHOT_FIELDS.includes(key)) {
      legacyBucket[key] = value
    }
  }

  const defaultPrefix = workspaceBlobPrefix(DEFAULT_WORKSPACE_ID)
  for (const [wsId, entries] of byWorkspace.entries()) {
    for (const blobKey of collectReferencedBlobKeys(entries, { workspaceId: wsId })) {
      keys.add(blobKey)
      if (wsId === DEFAULT_WORKSPACE_ID && blobKey.startsWith(defaultPrefix)) {
        keys.add(blobKey.slice(defaultPrefix.length))
      }
    }
  }
  for (const blobKey of collectReferencedBlobKeys(legacyBucket)) {
    keys.add(blobKey)
    if (!blobKey.startsWith('ws:')) {
      keys.add(`${defaultPrefix}${blobKey}`)
    }
  }
  return keys
}

export async function pruneWorkspaceUnusedBlobs(workspaceId, activeKeySet, { includeLegacy = false } = {}) {
  try {
    const db = await openDb()
    if (!db || !db.objectStoreNames.contains(BLOB_STORE_NAME)) return 0
    const prefix = workspaceBlobPrefix(workspaceId)
    const protectedKeys = new Set(activeKeySet || [])
    const allEntries = await loadAllCacheEntries()
    for (const key of collectAllEntriesReferencedBlobKeys(allEntries)) {
      protectedKeys.add(key)
    }
    const allKeys = await getExistingBlobKeys()
    const stale = []
    for (const key of allKeys) {
      const owned = key.startsWith(prefix) || (includeLegacy && !key.startsWith('ws:'))
      if (owned && !protectedKeys.has(key)) {
        stale.push(key)
      }
    }
    if (!stale.length) return 0
    await new Promise((resolve, reject) => {
      const tx = db.transaction(BLOB_STORE_NAME, 'readwrite')
      const store = tx.objectStore(BLOB_STORE_NAME)
      for (const key of stale) store.delete(key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error || new Error(t('cache.txAborted')))
    })
    return stale.length
  } catch {
    return 0
  }
}

export async function deleteWorkspaceCacheData(workspaceId, { includeLegacy = false } = {}) {
  try {
    const db = await openDb()
    if (!db) return { ok: false }
    const prefix = workspaceBlobPrefix(workspaceId)
    const allEntries = await loadAllCacheEntries()
    const targetSnapKeys = []
    const targetLogical = {}
    const otherLogicalByWs = new Map()

    for (const [key, value] of Object.entries(allEntries)) {
      if (key.startsWith(prefix)) {
        targetSnapKeys.push(key)
        targetLogical[key.slice(prefix.length)] = value
      } else if (includeLegacy && LEGACY_SNAPSHOT_FIELDS.includes(key)) {
        targetSnapKeys.push(key)
        if (targetLogical[key] === undefined) targetLogical[key] = value
      } else if (key.startsWith('ws:')) {
        const rest = key.slice(3)
        const sep = rest.indexOf(':')
        if (sep > 0) {
          const wsId = rest.slice(0, sep)
          const field = rest.slice(sep + 1)
          if (!otherLogicalByWs.has(wsId)) otherLogicalByWs.set(wsId, {})
          otherLogicalByWs.get(wsId)[field] = value
        }
      } else if (LEGACY_SNAPSHOT_FIELDS.includes(key)) {
        if (!otherLogicalByWs.has('__legacy__')) otherLogicalByWs.set('__legacy__', {})
        otherLogicalByWs.get('__legacy__')[key] = value
      }
    }

    const keepKeys = new Set()
    for (const [wsId, entries] of otherLogicalByWs.entries()) {
      for (const k of collectReferencedBlobKeys(entries, wsId === '__legacy__' ? {} : { workspaceId: wsId })) {
        keepKeys.add(k)
      }
    }

    const candidateBlobKeys = new Set(collectReferencedBlobKeys(targetLogical, { workspaceId }))
    if (includeLegacy) {
      for (const k of collectReferencedBlobKeys(targetLogical)) candidateBlobKeys.add(k)
    }
    const existingBlobKeys = await getExistingBlobKeys()
    for (const key of existingBlobKeys) {
      if (key.startsWith(prefix)) candidateBlobKeys.add(key)
    }

    const blobKeysToDelete = []
    for (const key of candidateBlobKeys) {
      if (!keepKeys.has(key)) blobKeysToDelete.push(key)
    }

    const stores = [STORE_NAME]
    if (blobKeysToDelete.length && db.objectStoreNames.contains(BLOB_STORE_NAME)) {
      stores.push(BLOB_STORE_NAME)
    }

    if (!targetSnapKeys.length && !blobKeysToDelete.length) return { ok: true, deletedBlobs: 0 }

    await new Promise((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite')
      const snapStore = tx.objectStore(STORE_NAME)
      for (const key of targetSnapKeys) snapStore.delete(key)
      if (stores.includes(BLOB_STORE_NAME)) {
        const blobStore = tx.objectStore(BLOB_STORE_NAME)
        for (const key of blobKeysToDelete) blobStore.delete(key)
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error || new Error(t('cache.txAborted')))
    })
    return { ok: true, deletedBlobs: blobKeysToDelete.length }
  } catch (e) {
    return { ok: false, error: e?.message || t('cache.deleteWorkspaceFailed') }
  }
}

export async function getTotalBlobBytes() {
  let total = 0
  try {
    const db = await openDb()
    if (!db || !db.objectStoreNames.contains(BLOB_STORE_NAME)) return 0
    await new Promise((resolve, reject) => {
      const tx = db.transaction(BLOB_STORE_NAME, 'readonly')
      const req = tx.objectStore(BLOB_STORE_NAME).openCursor()
      req.onsuccess = () => {
        const cursor = req.result
        if (cursor) {
          const val = cursor.value
          total += Number(val?.size) || Number(val?.blob?.size) || 0
          cursor.continue()
        } else {
          resolve()
        }
      }
      req.onerror = () => reject(req.error)
    })
  } catch { /* ignore */ }
  return total
}

export function computeCacheStatsFromEntries(allEntries = {}, { excludeWorkspaceId = '', blobTotalBytes = null } = {}) {
  const byWorkspace = new Map()
  const ensureWs = (wsId) => {
    if (!byWorkspace.has(wsId)) {
      byWorkspace.set(wsId, {
        inputs: [],
        resultsEdit: [],
        resultsGenerate: [],
        logs: [],
        promptHistory: [],
        hasNamespaced: {},
      })
    }
    return byWorkspace.get(wsId)
  }

  for (const [key, value] of Object.entries(allEntries || {})) {
    if (key.startsWith('ws:')) {
      const rest = key.slice(3)
      const sep = rest.indexOf(':')
      if (sep <= 0) continue
      const wsId = rest.slice(0, sep)
      const field = rest.slice(sep + 1)
      const bucket = ensureWs(wsId)
      bucket.hasNamespaced[field] = true
      if (field === 'inputs' && Array.isArray(value)) bucket.inputs = value
      else if (field === 'results-edit' && Array.isArray(value)) bucket.resultsEdit = value
      else if (field === 'results-generate' && Array.isArray(value)) bucket.resultsGenerate = value
      else if (field === 'logs' && Array.isArray(value)) bucket.logs = value
      else if (field === 'prompt-history' && Array.isArray(value)) bucket.promptHistory = value
    }
  }

  // Fallback legacy unprefixed entries into default workspace only where namespaced key is absent
  for (const [key, value] of Object.entries(allEntries || {})) {
    if (key.startsWith('ws:') || !LEGACY_SNAPSHOT_FIELDS.includes(key)) continue
    const bucket = ensureWs(DEFAULT_WORKSPACE_ID)
    if (bucket.hasNamespaced[key]) continue
    if (key === 'inputs' && Array.isArray(value)) bucket.inputs = value
    else if (key === 'results-edit' && Array.isArray(value)) bucket.resultsEdit = value
    else if (key === 'results-generate' && Array.isArray(value)) bucket.resultsGenerate = value
    else if (key === 'logs' && Array.isArray(value)) bucket.logs = value
    else if (key === 'prompt-history' && Array.isArray(value)) bucket.promptHistory = value
  }

  let inputCount = 0
  let resultCount = 0
  let logCount = 0
  let historyCount = 0
  let snapshotBytes = 0
  let textOnlyBytes = 0

  for (const [wsId, bucket] of byWorkspace.entries()) {
    if (excludeWorkspaceId && wsId === excludeWorkspaceId) continue
    inputCount += bucket.inputs.length
    resultCount += bucket.resultsEdit.length + bucket.resultsGenerate.length
    logCount += bucket.logs.length
    historyCount += bucket.promptHistory.length
    snapshotBytes += estimateSnapshotBytes(bucket)
    textOnlyBytes += estimateTextBytes(JSON.stringify({ logs: bucket.logs, promptHistory: bucket.promptHistory }))
  }

  const totalBytes = (typeof blobTotalBytes === 'number' && blobTotalBytes > 0)
    ? blobTotalBytes + textOnlyBytes
    : snapshotBytes

  return {
    totalBytes,
    inputCount,
    resultCount,
    logCount,
    historyCount,
  }
}

export async function clearAllCacheEntries() {
  try {
    const db = await openDb()
    if (!db) return { ok: false }
    const stores = [STORE_NAME]
    if (db.objectStoreNames.contains(BLOB_STORE_NAME)) stores.push(BLOB_STORE_NAME)
    await new Promise((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite')
      for (const name of stores) {
        tx.objectStore(name).clear()
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error || new Error(t('cache.txAborted')))
    })
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e?.message || t('cache.clearFailed') }
  }
}

export async function getLocalCacheStats({ excludeWorkspaceId = '' } = {}) {
  const allEntries = await loadAllCacheEntries()
  const blobTotalBytes = excludeWorkspaceId ? null : await getTotalBlobBytes()
  return computeCacheStatsFromEntries(allEntries, { excludeWorkspaceId, blobTotalBytes })
}
