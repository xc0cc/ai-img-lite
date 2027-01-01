import { ref, reactive } from 'vue'
import { createApiClient } from '../utils/api.js'
import { base64ToBlob, blobToBase64 } from '../utils/image.js'
import { buildHighlightedOverlayBlob } from '../utils/mask.js'
import { isCancelError, t } from '../i18n/index.js'

const MAX_LOG_ENTRIES = 500

function normalizeRetryCount(value, fallback = 10) {
  if (value === '' || value == null) return fallback
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.min(30, Math.max(0, Math.round(num)))
}

function normalizeTimeoutMs(config) {
  if (typeof config?.timeoutMs === 'number' && Number.isFinite(config.timeoutMs) && config.timeoutMs > 0) {
    return config.timeoutMs
  }
  const sec = Number(config?.timeoutSec)
  if (Number.isFinite(sec) && sec > 0) {
    return Math.min(600, Math.max(15, Math.round(sec))) * 1000
  }
  return 120000
}

export function useImageProcessing() {
  const processing = ref(false)
  const progress = ref({ current: 0, total: 0 })
  const error = ref(null)
  const logs = reactive([])
  let processAbort = null
  let retryAborts = new Set()
  let taskTotal = 0
  let taskDone = 0

  function syncProgress() {
    progress.value = { current: taskDone, total: taskTotal }
    processing.value = taskTotal > taskDone
  }

  function getClient(config, onRetry) {
    return createApiClient(
      config.baseUrl,
      config.apiKey,
      config.model,
      config.apiMode,
      config.retry429,
      normalizeRetryCount(config.retryCount, 10),
      onRetry,
      2000,
      normalizeTimeoutMs(config),
      config.retryRules
    )
  }

  function trimLogsIfNeeded() {
    if (logs.length > MAX_LOG_ENTRIES) {
      logs.splice(0, logs.length - MAX_LOG_ENTRIES)
    }
  }

  function updateLog(id, patch) {
    const idx = logs.findIndex(l => l.id === id)
    if (idx >= 0) {
      const existing = logs[idx]
      const next = { ...existing, ...patch }
      if ((patch.status === 'success' || patch.status === 'failed') && existing.endTime == null) {
        const endTime = patch.endTime ?? Date.now()
        next.endTime = endTime
        next.durationMs = patch.durationMs ?? Math.max(0, endTime - (existing.startTime || endTime))
      }
      logs.splice(idx, 1, next)
    } else {
      const startTime = patch.startTime ?? Date.now()
      logs.push({
        id,
        name: patch.name || id,
        status: 'processing',
        statusCode: null,
        error: null,
        retryCount: 0,
        startTime,
        endTime: null,
        durationMs: null,
        ...patch,
      })
      trimLogsIfNeeded()
    }
  }

  async function processAll(images, config, onResult) {
    error.value = null
    taskTotal = images.length
    taskDone = 0
    syncProgress()
    const abort = new AbortController()
    processAbort = abort

    const concurrency = Math.min(20, Math.max(1, Number(config.concurrency) || 9))
    let nextIdx = 0

    async function worker() {
      while (nextIdx < images.length && !abort.signal.aborted) {
        const i = nextIdx++
        const img = images[i]
        const logId = logs.some(l => l.id === img.id)
          ? `${img.id}_run_${Date.now()}_${i}`
          : img.id
        const itemMode = img.mode === 'generate' ? 'generate' : 'edit'

        updateLog(logId, {
          name: img.name,
          imageId: img.id,
          resultId: img.id,
          mode: itemMode,
          status: 'processing',
          statusCode: null,
          error: null,
          retryCount: 0,
          type: t('log.typeInitial'),
        })

        const onRetry = (code, count) => {
          updateLog(logId, { status: 'retrying', statusCode: code, retryCount: count })
        }

        const client = getClient(config, onRetry)
        await processOne(client, img, config, onResult, abort.signal, { notifyOnCancel: false, logId })

        if (abort.signal.aborted) return
        taskDone++
        syncProgress()
      }
    }

    const workers = Array.from({ length: concurrency }, () => worker())
    await Promise.all(workers)

    if (processAbort === abort) {
      processAbort = null
    }
  }

  async function processOne(client, img, config, onResult, signal, options = {}) {
    const logId = options.logId || img.id
    const existingLog = logs.find(l => l.id === logId)
    const startedAt = existingLog?.startTime ?? Date.now()
    try {
      const hasExplicitImageOptions = config.imageOptions !== undefined && config.imageOptions !== null
      const imageOptions = config.imageOptions || {}
      const requestOptions = img.mode === 'generate'
        ? (hasExplicitImageOptions
            ? imageOptions
            : (config.generationSize && config.generationSize !== 'auto'
                ? { size: config.generationSize }
                : {}))
        : imageOptions
      const effectiveSystemPrompt = img.systemPrompt !== undefined ? img.systemPrompt : config.systemPrompt
      const effectiveUserPrompt = img.userPrompt !== undefined ? img.userPrompt : config.userPrompt
      const hasMultiRef = img.mode !== 'generate' && Array.isArray(img.referenceImages) && img.referenceImages.length > 0
      let result
      if (img.mode === 'generate') {
        result = await client.generateImage(effectiveSystemPrompt, effectiveUserPrompt, signal, requestOptions)
      } else if (hasMultiRef) {
        const resolvedRefs = await Promise.all(img.referenceImages.map(async (ref) => {
          if (ref.base64 || !ref.blob) return ref
          return { ...ref, base64: await blobToBase64(ref.blob) }
        }))
        result = await client.processImages(resolvedRefs, effectiveSystemPrompt, effectiveUserPrompt, signal, imageOptions)
      } else {
        const inputBase64 = img.base64 || (img.blob ? await blobToBase64(img.blob) : '')
        let effectiveOptions = imageOptions
        if (img.maskBlob) {
          effectiveOptions = { ...imageOptions }
          if (img.maskKeepRatio !== false) {
            delete effectiveOptions.size
            delete effectiveOptions.aspectRatio
          }
          if (config.apiMode === 'chat') {
            const sourceBlob = img.blob || (inputBase64 ? base64ToBlob(inputBase64, img.mimeType || 'image/png') : null)
            if (sourceBlob) {
              const overlayBlob = await buildHighlightedOverlayBlob(sourceBlob, img.maskBlob)
              effectiveOptions.maskOverlayBase64 = await blobToBase64(overlayBlob)
            }
          } else {
            effectiveOptions.maskBase64 = await blobToBase64(img.maskBlob)
          }
        }
        result = await client.processImage(inputBase64, img.mimeType, effectiveSystemPrompt, effectiveUserPrompt, signal, effectiveOptions)
      }
      const endTime = Date.now()
      const durationMs = Math.max(0, endTime - startedAt)
      if (result.base64) {
        updateLog(logId, { status: 'success', statusCode: 200, endTime, durationMs })
        onResult({ id: img.id, name: img.name, task: img, ...result, durationMs, success: true })
      } else if (result.text) {
        const preview = String(result.text).trim().replace(/\s+/g, ' ').slice(0, 180)
        const textError = preview ? t('api.modelTextOnly', { preview }) : 'Model returned text only'
        updateLog(logId, { status: 'failed', error: textError, endTime, durationMs })
        onResult({ id: img.id, name: img.name, task: img, text: result.text, durationMs, success: false, error: textError })
      } else {
        updateLog(logId, { status: 'success', statusCode: 200, endTime, durationMs })
        onResult({ id: img.id, name: img.name, task: img, ...result, durationMs, success: true })
      }
    } catch (e) {
      const endTime = Date.now()
      const durationMs = Math.max(0, endTime - startedAt)
      const msg = e?.message || t('common.unknownError')
      if (isCancelError(e)) {
        const cancelMsg = t('common.cancelled')
        updateLog(logId, { status: 'failed', error: cancelMsg, endTime, durationMs })
        if (options.notifyOnCancel) {
          onResult({ id: img.id, name: img.name, task: img, durationMs, success: false, cancelled: true, error: cancelMsg })
        }
        return
      }
      const codeMatch = msg.match(/API error (\d+)/)
      const statusCode = codeMatch ? parseInt(codeMatch[1], 10) : null
      updateLog(logId, {
        status: 'failed',
        statusCode,
        error: msg,
        endTime,
        durationMs,
      })
      onResult({ id: img.id, name: img.name, task: img, durationMs, statusCode, success: false, error: msg })
    }
  }

  async function retryImage(image, config, onResult) {
    if (!processing.value) {
      taskTotal = 0
      taskDone = 0
    }
    const abort = new AbortController()
    retryAborts.add(abort)

    taskTotal++
    syncProgress()

    const logId = `${image.id}_retry_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const itemMode = image.mode === 'generate' ? 'generate' : 'edit'

    updateLog(logId, {
      name: image.name,
      imageId: image.id,
      resultId: config?.resultId || image.id,
      mode: itemMode,
      status: 'processing',
      statusCode: null,
      error: null,
      retryCount: 0,
      type: t('log.typeRetry'),
    })

    const onRetry = (code, count) => {
      updateLog(logId, { status: 'retrying', statusCode: code, retryCount: count })
    }

    const retryImg = { ...image, id: logId }

    const client = getClient(config, onRetry)
    try {
      await processOne(client, retryImg, config, onResult, abort.signal, { notifyOnCancel: true, logId })
    } finally {
      retryAborts.delete(abort)
    }

    if (!abort.signal.aborted) {
      taskDone++
      syncProgress()
    }
  }

  async function retryTasks(entries, sharedConfig, onItemResult) {
    if (!Array.isArray(entries) || !entries.length) return
    if (!processing.value) {
      taskTotal = 0
      taskDone = 0
    }

    const abort = new AbortController()
    retryAborts.add(abort)

    taskTotal += entries.length
    syncProgress()

    const concurrency = Math.min(20, Math.max(1, Number(sharedConfig.concurrency) || 9))
    let nextIdx = 0
    const startedIndices = new Set()

    async function worker() {
      while (nextIdx < entries.length && !abort.signal.aborted) {
        const i = nextIdx++
        startedIndices.add(i)
        const entry = entries[i]
        const task = entry.task
        const itemConfig = entry.config ? { ...sharedConfig, ...entry.config } : sharedConfig
        const logId = `${task.id}_retry_${Date.now()}_${i}`
        const itemMode = task.mode === 'generate' ? 'generate' : 'edit'

        updateLog(logId, {
          name: task.name,
          imageId: task.id,
          resultId: entry.resultId || task.id,
          mode: itemMode,
          status: 'processing',
          statusCode: null,
          error: null,
          retryCount: 0,
          type: t('log.typeRetry'),
        })

        const onRetry = (code, count) => {
          updateLog(logId, { status: 'retrying', statusCode: code, retryCount: count })
        }

        const retryImg = { ...task, id: logId }
        const client = getClient(itemConfig, onRetry)
        await processOne(
          client,
          retryImg,
          itemConfig,
          (result) => onItemResult(entry, result),
          abort.signal,
          { notifyOnCancel: true, logId }
        )

        if (abort.signal.aborted) return
        taskDone++
        syncProgress()
      }
    }

    const workers = Array.from({ length: Math.min(concurrency, entries.length) }, () => worker())
    try {
      await Promise.all(workers)
      if (abort.signal.aborted) {
        for (let i = 0; i < entries.length; i++) {
          if (startedIndices.has(i)) continue
          const entry = entries[i]
          const task = entry.task
          onItemResult(entry, {
            id: entry.resultId || task.id,
            name: entry.displayName || task.name,
            task,
            durationMs: 0,
            success: false,
            cancelled: true,
            error: t('common.cancelled'),
          })
        }
      }
    } finally {
      retryAborts.delete(abort)
    }
  }

  function cancel() {
    if (processAbort) {
      processAbort.abort()
      processAbort = null
    }
    for (const a of retryAborts) a.abort()
    retryAborts.clear()
    taskTotal = 0
    taskDone = 0
    syncProgress()
  }

  function clearLogs() {
    logs.splice(0)
  }

  function restoreLogs(savedLogs) {
    logs.splice(0)
    if (Array.isArray(savedLogs) && savedLogs.length) {
      logs.push(...savedLogs)
    }
  }

  return { processing, progress, error, logs, processAll, retryImage, retryTask: retryImage, retryTasks, cancel, clearLogs, restoreLogs }
}
