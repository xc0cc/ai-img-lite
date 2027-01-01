import { base64ToBlob, dedupeFilename, downloadBlob } from '../utils/image.js'
import { convertImageBlob, formatExportFilename, normalizeDownloadOptions } from '../utils/imageExport.js'
import { t } from '../i18n/index.js'

function pickImageMimeType(contentType, blobType) {
  const candidates = [contentType, blobType]
  for (const raw of candidates) {
    const mime = String(raw || '').split(';')[0].trim().toLowerCase()
    if (mime.startsWith('image/')) return mime
  }
  return ''
}

async function fetchRemoteImageBlob(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const blob = await res.blob()
  const mimeType = pickImageMimeType(res.headers?.get?.('content-type'), blob.type)
  return { blob, mimeType }
}

export function useDownload() {
  async function downloadImage(result, rawOptions = {}, context = {}) {
    const options = normalizeDownloadOptions(rawOptions)
    if (result.blob || result.base64) {
      const sourceMime = result.mimeType || result.blob?.type || 'image/png'
      const sourceBlob = result.blob || base64ToBlob(result.base64, sourceMime)
      const { blob: outBlob, mimeType: outMime } = await convertImageBlob(sourceBlob, options)
      const name = formatExportFilename(result.name, outMime || sourceMime, options, context)
      downloadBlob(outBlob, name)
      return { ok: true }
    }
    if (result.url) {
      try {
        const { blob, mimeType } = await fetchRemoteImageBlob(result.url)
        const sourceMime = mimeType || result.mimeType || 'image/png'
        const { blob: outBlob, mimeType: outMime } = await convertImageBlob(blob, options)
        const name = formatExportFilename(result.name, outMime || sourceMime, options, context)
        downloadBlob(outBlob, name)
        return { ok: true }
      } catch (e) {
        const isHttpError = /^HTTP \d+/.test(e.message || '')
        if (!isHttpError && typeof window !== 'undefined' && typeof window.open === 'function') {
          window.open(result.url, '_blank', 'noopener,noreferrer')
          return {
            ok: false,
            openedInNewTab: true,
            error: t('export.remoteDownloadCors'),
          }
        }
        return { ok: false, error: t('export.downloadFailed', { error: e.message }) }
      }
    }
    return { ok: false, error: t('export.noDownloadableData') }
  }

  async function downloadAllZip(results, rawOptions = {}, context = {}) {
    const items = (Array.isArray(results) ? results : []).filter(r => r && r.success && (r.blob || r.base64 || r.url))
    if (!items.length) {
      throw new Error(t('export.noPackableSuccess'))
    }

    const options = normalizeDownloadOptions(rawOptions)
    const needTransform = options.format !== 'original' || options.sizeMode !== 'original'
    const splitFolders = options.includeOriginalInZip
    const JSZip = (await import('jszip')).default
    const zip = new JSZip()
    const usedExportNames = new Set()
    const usedOriginalNames = new Set()
    let added = 0
    const failed = []

    const writeEntry = async (baseZipPath, usedSet, r, sourceMime, sourceBlob, itemCtx, isOriginal) => {
      if (isOriginal) {
        const origName = dedupeFilename(formatExportFilename(r.name, sourceMime, options, itemCtx), usedSet)
        const fullPath = `${baseZipPath}${origName}`
        if (r.base64 && !sourceBlob) {
          zip.file(fullPath, r.base64, { base64: true })
        } else {
          const blobToWrite = sourceBlob || base64ToBlob(r.base64, sourceMime)
          zip.file(fullPath, await blobToWrite.arrayBuffer())
        }
        return
      }
      if (!needTransform && r.base64 && !sourceBlob) {
        const name = dedupeFilename(formatExportFilename(r.name, sourceMime, options, itemCtx), usedSet)
        zip.file(`${baseZipPath}${name}`, r.base64, { base64: true })
      } else {
        const blobToConvert = sourceBlob || base64ToBlob(r.base64, sourceMime)
        const { blob: outBlob, mimeType: outMime } = await convertImageBlob(blobToConvert, options)
        const name = dedupeFilename(formatExportFilename(r.name, outMime || sourceMime, options, itemCtx), usedSet)
        zip.file(`${baseZipPath}${name}`, await outBlob.arrayBuffer())
      }
    }

    const exportDir = splitFolders ? t('export.exportDir') : ''
    const originalDir = t('export.originalDir')

    for (let i = 0; i < items.length; i++) {
      const r = items[i]
      const itemCtx = { ...context, index: i + 1 }
      if (r.blob || r.base64) {
        const sourceMime = r.mimeType || r.blob?.type || 'image/png'
        const sourceBlob = r.blob || null
        await writeEntry(exportDir, usedExportNames, r, sourceMime, sourceBlob, itemCtx, false)
        if (splitFolders) {
          await writeEntry(originalDir, usedOriginalNames, r, sourceMime, sourceBlob, itemCtx, true)
        }
        added++
      } else if (r.url) {
        try {
          const { blob, mimeType } = await fetchRemoteImageBlob(r.url)
          const sourceMime = mimeType || r.mimeType || 'image/png'
          await writeEntry(exportDir, usedExportNames, r, sourceMime, blob, itemCtx, false)
          if (splitFolders) {
            await writeEntry(originalDir, usedOriginalNames, r, sourceMime, blob, itemCtx, true)
          }
          added++
        } catch (e) {
          failed.push({ name: r.name, error: e.message })
        }
      }
    }

    if (added === 0) {
      throw new Error(failed.length ? t('export.allRemoteFailed') : t('export.noPackableSuccess'))
    }

    const blob = await zip.generateAsync({ type: 'blob' })
    downloadBlob(blob, 'processed-images.zip')
    return { added, failed }
  }

  return { downloadImage, downloadAllZip }
}
