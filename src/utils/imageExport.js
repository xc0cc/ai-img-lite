import { buildDownloadFilename, getExtFromMime } from './image.js'
import { t } from '../i18n/index.js'

export const DOWNLOAD_FORMATS = ['original', 'image/jpeg', 'image/webp', 'image/png']
export const DOWNLOAD_QUALITIES = [0.95, 0.9, 0.8, 0.7]
export const DOWNLOAD_SIZE_MODES = ['original', 'maxEdge', 'fixed']
export const DOWNLOAD_MAX_EDGE_PRESETS = [2048, 1536, 1024]
export const DOWNLOAD_FIT_MODES = ['cover', 'contain']
export const DOWNLOAD_FIXED_PRESETS = [
  { key: '1024x1024', label: '1:1 (1024×1024)', width: 1024, height: 1024 },
  { key: '2048x2048', label: '1:1 (2048×2048)', width: 2048, height: 2048 },
  { key: '1920x1080', label: '16:9 (1920×1080)', width: 1920, height: 1080 },
  { key: '1080x1920', label: '9:16 (1080×1920)', width: 1080, height: 1920 },
  { key: '1600x1200', label: '4:3 (1600×1200)', width: 1600, height: 1200 },
  { key: '1200x1600', label: '3:4 (1200×1600)', width: 1200, height: 1600 },
]

export const DEFAULT_DOWNLOAD_OPTIONS = {
  format: 'original',
  quality: 0.9,
  namePrefix: '',
  sizeMode: 'original',
  maxEdge: 1536,
  fixedWidth: 1024,
  fixedHeight: 1024,
  fitMode: 'cover',
  includeOriginalInZip: false,
}

function clampDim(value, fallback) {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.min(8192, Math.max(64, Math.round(num)))
}

export function normalizeDownloadOptions(raw = {}) {
  const format = DOWNLOAD_FORMATS.includes(raw?.format) ? raw.format : 'original'
  const qNum = Number(raw?.quality)
  const quality = Number.isFinite(qNum) ? Math.min(1, Math.max(0.5, qNum)) : 0.9
  const namePrefix = typeof raw?.namePrefix === 'string' ? raw.namePrefix.slice(0, 60) : ''
  const sizeMode = DOWNLOAD_SIZE_MODES.includes(raw?.sizeMode) ? raw.sizeMode : 'original'
  const maxEdge = clampDim(raw?.maxEdge, DEFAULT_DOWNLOAD_OPTIONS.maxEdge)
  const fixedWidth = clampDim(raw?.fixedWidth, DEFAULT_DOWNLOAD_OPTIONS.fixedWidth)
  const fixedHeight = clampDim(raw?.fixedHeight, DEFAULT_DOWNLOAD_OPTIONS.fixedHeight)
  const fitMode = DOWNLOAD_FIT_MODES.includes(raw?.fitMode) ? raw.fitMode : 'cover'
  const includeOriginalInZip = Boolean(raw?.includeOriginalInZip)
  return {
    format,
    quality,
    namePrefix,
    sizeMode,
    maxEdge,
    fixedWidth,
    fixedHeight,
    fitMode,
    includeOriginalInZip,
  }
}

export function computeExportDrawLayout(srcWidth, srcHeight, rawOptions = {}) {
  const w = Math.max(1, Math.round(Number(srcWidth) || 1))
  const h = Math.max(1, Math.round(Number(srcHeight) || 1))
  const opts = normalizeDownloadOptions(rawOptions)

  if (opts.sizeMode === 'maxEdge') {
    const longest = Math.max(w, h)
    if (longest > opts.maxEdge) {
      const ratio = opts.maxEdge / longest
      const outW = Math.max(1, Math.round(w * ratio))
      const outH = Math.max(1, Math.round(h * ratio))
      return {
        canvasWidth: outW,
        canvasHeight: outH,
        sx: 0,
        sy: 0,
        sw: w,
        sh: h,
        dx: 0,
        dy: 0,
        dw: outW,
        dh: outH,
        resized: true,
      }
    }
    return {
      canvasWidth: w,
      canvasHeight: h,
      sx: 0,
      sy: 0,
      sw: w,
      sh: h,
      dx: 0,
      dy: 0,
      dw: w,
      dh: h,
      resized: false,
    }
  }

  if (opts.sizeMode === 'fixed') {
    const tw = opts.fixedWidth
    const th = opts.fixedHeight
    const resized = w !== tw || h !== th
    if (opts.fitMode === 'contain') {
      const scale = Math.min(tw / w, th / h)
      const dw = Math.max(1, Math.round(w * scale))
      const dh = Math.max(1, Math.round(h * scale))
      return {
        canvasWidth: tw,
        canvasHeight: th,
        sx: 0,
        sy: 0,
        sw: w,
        sh: h,
        dx: Math.round((tw - dw) / 2),
        dy: Math.round((th - dh) / 2),
        dw,
        dh,
        resized,
      }
    }
    // cover: 居中裁切铺满
    const srcRatio = w / h
    const dstRatio = tw / th
    let sx = 0
    let sy = 0
    let sw = w
    let sh = h
    if (srcRatio > dstRatio) {
      sw = Math.max(1, Math.round(h * dstRatio))
      sx = Math.round((w - sw) / 2)
    } else if (srcRatio < dstRatio) {
      sh = Math.max(1, Math.round(w / dstRatio))
      sy = Math.round((h - sh) / 2)
    }
    return {
      canvasWidth: tw,
      canvasHeight: th,
      sx,
      sy,
      sw,
      sh,
      dx: 0,
      dy: 0,
      dw: tw,
      dh: th,
      resized,
    }
  }

  return {
    canvasWidth: w,
    canvasHeight: h,
    sx: 0,
    sy: 0,
    sw: w,
    sh: h,
    dx: 0,
    dy: 0,
    dw: w,
    dh: h,
    resized: false,
  }
}

export function formatExportPrefix(template, context = {}) {
  const raw = String(template || '').trim()
  if (!raw) return ''
  const now = context.now instanceof Date ? context.now : new Date()
  const pad = n => String(n).padStart(2, '0')
  const dateStr = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
  const timeStr = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  const modeStr = context.mode === 'generate' ? t('common.modeGenerateShort') : t('common.modeEditShort')
  const indexStr = context.index != null ? String(context.index).padStart(2, '0') : ''

  return raw
    .replace(/\{date\}/gi, dateStr)
    .replace(/\{time\}/gi, timeStr)
    .replace(/\{mode\}/gi, modeStr)
    .replace(/\{index\}/gi, indexStr)
}

export function formatExportFilename(rawName, mimeType, options = {}, context = {}) {
  const baseName = buildDownloadFilename(rawName, mimeType)
  const prefix = formatExportPrefix(options?.namePrefix, context)
  if (!prefix) return baseName
  const safePrefix = prefix.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim()
  if (!safePrefix) return baseName
  const dotIdx = baseName.lastIndexOf('.')
  const stem = dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName
  const ext = dotIdx > 0 ? baseName.slice(dotIdx) : `.${getExtFromMime(mimeType)}`
  return `${safePrefix}${stem}${ext}`
}

export async function convertImageBlob(blob, targetFormatOrOptions = 'original', quality = 0.9) {
  const opts = typeof targetFormatOrOptions === 'object' && targetFormatOrOptions !== null
    ? normalizeDownloadOptions(targetFormatOrOptions)
    : normalizeDownloadOptions({ format: targetFormatOrOptions, quality })

  const sourceMime = String(blob?.type || '').toLowerCase()
  if (sourceMime === 'image/svg+xml' || sourceMime === 'image/gif') {
    return { blob, mimeType: sourceMime, converted: false }
  }
  const needFormatConvert = opts.format !== 'original' && !(opts.format === 'image/png' && sourceMime === 'image/png')
  const needResize = opts.sizeMode !== 'original'

  if (!blob || (!needFormatConvert && !needResize)) {
    return { blob, mimeType: sourceMime || 'image/png', converted: false }
  }
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return { blob, mimeType: sourceMime || 'image/png', converted: false }
  }

  const encodeMime = opts.format !== 'original'
    ? opts.format
    : (['image/png', 'image/jpeg', 'image/webp'].includes(sourceMime) ? sourceMime : 'image/png')

  const url = URL.createObjectURL(blob)
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = reject
      el.src = url
    })
    const natW = img.naturalWidth || img.width
    const natH = img.naturalHeight || img.height
    const layout = computeExportDrawLayout(natW, natH, opts)

    if (!needFormatConvert && !layout.resized) {
      return { blob, mimeType: sourceMime || 'image/png', converted: false }
    }

    const canvas = document.createElement('canvas')
    canvas.width = layout.canvasWidth
    canvas.height = layout.canvasHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return { blob, mimeType: sourceMime || 'image/png', converted: false }
    }
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    if (encodeMime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    ctx.drawImage(
      img,
      layout.sx,
      layout.sy,
      layout.sw,
      layout.sh,
      layout.dx,
      layout.dy,
      layout.dw,
      layout.dh
    )
    const encodeQuality = encodeMime === 'image/png' ? undefined : opts.quality
    const outBlob = await new Promise(resolve => canvas.toBlob(resolve, encodeMime, encodeQuality))
    if (!outBlob) {
      return { blob, mimeType: sourceMime || 'image/png', converted: false }
    }
    return {
      blob: outBlob,
      mimeType: outBlob.type || encodeMime,
      converted: true,
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}
