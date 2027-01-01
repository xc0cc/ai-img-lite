import { buildDownloadFilename, dedupeFilename } from './image.js'
import { t } from '../i18n/index.js'

const BOM = '\uFEFF'
const FORMULA_PREFIX = /^[=+\-@\t\r]/
const PURE_SIGNED_NUMBER = /^[+-]\d+(?:\.\d+)?$/

export function escapeCsvCell(value) {
  const str = value == null ? '' : String(value)
  const safe = (FORMULA_PREFIX.test(str) && !PURE_SIGNED_NUMBER.test(str))
    ? `'${str}`
    : str
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`
  }
  return safe
}

function formatDateTime(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return ''
  if (ms < 59950) return `${(ms / 1000).toFixed(1)}s`
  const totalSec = Math.round(ms / 1000)
  return `${Math.floor(totalSec / 60)}m ${String(totalSec % 60).padStart(2, '0')}s`
}

function formatSize(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function statusLabel(status) {
  if (status === 'processing' || status === 'retrying' || status === 'success' || status === 'failed') {
    return t(`log.status.${status}`)
  }
  return status || ''
}

function logTypeLabel(type) {
  if (!type || type === '首次' || type === 'Initial') return t('log.typeInitial')
  if (type === '重试' || type === 'Retry') return t('log.typeRetry')
  return type
}

function stripLogSuffix(id) {
  return String(id || '').replace(/_(?:retry|run)_\d+(?:_[a-z0-9]+)*$/i, '')
}

export function buildRecordsCsv({ logs = [], editResults = [], generateResults = [], fileMap = {} } = {}) {
  const header = t('export.recordsHeader')
  const rows = [header.map(escapeCsvCell).join(',')]

  const resultById = new Map()
  const resultByImageId = new Map()
  for (const r of editResults) {
    const entry = { item: r, modeLabel: t('common.modeEdit') }
    resultById.set(r.id, entry)
    if (r.imageId && !resultByImageId.has(r.imageId)) resultByImageId.set(r.imageId, entry)
    if (r.task?.id && !resultByImageId.has(r.task.id)) resultByImageId.set(r.task.id, entry)
  }
  for (const r of generateResults) {
    const entry = { item: r, modeLabel: t('common.modeGenerate') }
    resultById.set(r.id, entry)
    if (r.imageId && !resultByImageId.has(r.imageId)) resultByImageId.set(r.imageId, entry)
    if (r.task?.id && !resultByImageId.has(r.task.id)) resultByImageId.set(r.task.id, entry)
  }

  let index = 1
  if (logs.length) {
    for (const log of logs) {
      const strippedId = stripLogSuffix(log.id)
      const matched = (log.resultId && resultById.get(log.resultId))
        || resultById.get(log.id)
        || (log.imageId && (resultById.get(log.imageId) || resultByImageId.get(log.imageId)))
        || (strippedId && (resultById.get(strippedId) || resultByImageId.get(strippedId)))
        || null
      const r = matched?.item
      const modeLabel = log.mode === 'generate'
        ? t('common.modeGenerate')
        : (log.mode === 'edit'
            ? t('common.modeEdit')
            : (matched?.modeLabel || (r?.task?.mode === 'generate' ? t('common.modeGenerate') : t('common.modeEdit'))))
      const promptText = r?.task?.userPrompt || ''
      const archivePath = log.status === 'success'
        ? ((log.resultId && fileMap[log.resultId]) || fileMap[log.id] || (r ? fileMap[r.id] : '') || '')
        : ''
      rows.push([
        index++,
        modeLabel,
        logTypeLabel(log.type),
        log.name || r?.name || '',
        statusLabel(log.status),
        log.statusCode === 0 ? t('log.networkError') : (log.statusCode ?? ''),
        log.retryCount ?? 0,
        formatDateTime(log.startTime),
        formatDateTime(log.endTime),
        formatDuration(log.durationMs),
        log.status === 'success' ? formatSize(r?.sizeBytes) : '',
        promptText,
        archivePath,
        log.status === 'failed' ? (log.error || '') : '',
      ].map(escapeCsvCell).join(','))
    }
  } else {
    const combined = [
      ...editResults.map(item => ({ item, modeLabel: t('common.modeEdit') })),
      ...generateResults.map(item => ({ item, modeLabel: t('common.modeGenerate') })),
    ]
    for (const { item: r, modeLabel } of combined) {
      rows.push([
        index++,
        modeLabel,
        t('log.typeInitial'),
        r.name || '',
        r.success ? t('log.status.success') : t('log.status.failed'),
        '',
        0,
        '',
        '',
        formatDuration(r.durationMs),
        formatSize(r.sizeBytes),
        r.task?.userPrompt || '',
        fileMap[r.id] || '',
        r.success ? '' : (r.error || ''),
      ].map(escapeCsvCell).join(','))
    }
  }

  return `${BOM}${rows.join('\r\n')}`
}

export function buildPromptHistoryCsv(history = []) {
  const header = t('export.historyHeader')
  const rows = [header.map(escapeCsvCell).join(',')]
  history.forEach((entry, i) => {
    rows.push([
      i + 1,
      entry.mode === 'generate' ? t('common.modeGenerate') : t('common.modeEdit'),
      entry.model || '',
      formatDateTime(entry.usedAt),
      entry.text || '',
    ].map(escapeCsvCell).join(','))
  })
  return `${BOM}${rows.join('\r\n')}`
}

function buildArchiveFilename() {
  const d = new Date()
  const pad = n => String(n).padStart(2, '0')
  return `ai-img-lite-archive-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.zip`
}

async function resolveResultZipData(result) {
  if (result?.blob) {
    const bytes = new Uint8Array(await result.blob.arrayBuffer())
    return {
      data: bytes,
      options: undefined,
      mime: result.mimeType || result.blob.type || 'image/png',
    }
  }
  if (result?.base64) {
    return {
      data: result.base64,
      options: { base64: true },
      mime: result.mimeType || 'image/png',
    }
  }
  if (result?.url) {
    const res = await fetch(result.url)
    if (!res.ok) return null
    const blob = await res.blob()
    const bytes = new Uint8Array(await blob.arrayBuffer())
    return {
      data: bytes,
      options: undefined,
      mime: result.mimeType || blob.type || 'image/png',
    }
  }
  return null
}

export async function exportArchiveZip({ images = [], editResults = [], generateResults = [], logs = [], promptHistory = [] } = {}) {
  const hasAny = images.length || editResults.length || generateResults.length || logs.length || promptHistory.length
  if (!hasAny) {
    throw new Error(t('export.noContent'))
  }

  const JSZip = (await import('jszip')).default
  const zip = new JSZip()
  const fileMap = {}
  let fileCount = 0

  if (images.length) {
    const used = new Set()
    const folder = zip.folder('inputs')
    for (const img of images) {
      if (!img?.blob && !img?.base64) continue
      const mime = img.mimeType || img.blob?.type || 'image/png'
      const filename = dedupeFilename(buildDownloadFilename(img.name, mime), used)
      if (img.blob) {
        const bytes = new Uint8Array(await img.blob.arrayBuffer())
        folder.file(filename, bytes)
      } else {
        folder.file(filename, img.base64, { base64: true })
      }
      fileCount++
    }
  }

  if (editResults.length) {
    const used = new Set()
    const folder = zip.folder('results-edit')
    for (const r of editResults) {
      if (!r?.success) continue
      try {
        const entry = await resolveResultZipData(r)
        if (!entry) continue
        const filename = dedupeFilename(buildDownloadFilename(r.name, entry.mime), used)
        folder.file(filename, entry.data, entry.options)
        fileMap[r.id] = `results-edit/${filename}`
        fileCount++
      } catch { /* skip broken remote image */ }
    }
  }

  if (generateResults.length) {
    const used = new Set()
    const folder = zip.folder('results-generate')
    for (const r of generateResults) {
      if (!r?.success) continue
      try {
        const entry = await resolveResultZipData(r)
        if (!entry) continue
        const filename = dedupeFilename(buildDownloadFilename(r.name, entry.mime), used)
        folder.file(filename, entry.data, entry.options)
        fileMap[r.id] = `results-generate/${filename}`
        fileCount++
      } catch { /* skip broken remote image */ }
    }
  }

  zip.file(t('export.recordsCsvName'), buildRecordsCsv({ logs, editResults, generateResults, fileMap }))
  if (promptHistory.length) {
    zip.file(t('export.historyCsvName'), buildPromptHistoryCsv(promptHistory))
  }

  const bytes = await zip.generateAsync({ type: 'uint8array' })
  const blob = new Blob([bytes], { type: 'application/zip' })
  return {
    blob,
    filename: buildArchiveFilename(),
    fileCount,
  }
}
