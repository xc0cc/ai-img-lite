export function computeScaledDimensions(width, height, maxEdge) {
  if (!maxEdge || maxEdge <= 0 || !width || !height) {
    return { width: width || 0, height: height || 0, scaled: false }
  }
  const longest = Math.max(width, height)
  if (longest <= maxEdge) {
    return { width, height, scaled: false }
  }
  const ratio = maxEdge / longest
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
    scaled: true,
  }
}

export async function blobToBase64(blob) {
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        const dataUrl = String(reader.result || '')
        const commaIdx = dataUrl.indexOf(',')
        resolve(commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl)
      }
      reader.onerror = reject
      reader.readAsDataURL(blob)
    })
  }
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = reader.result
      const commaIdx = dataUrl.indexOf(',')
      resolve({
        base64: dataUrl.slice(commaIdx + 1),
        mimeType: file.type || 'image/png',
        name: file.name,
        size: file.size,
        dataUrl,
      })
    }
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

function loadImageElement(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = (err) => {
      URL.revokeObjectURL(url)
      reject(err)
    }
    img.src = url
  })
}

async function resizeImageBlobIfNeeded(file, maxEdge) {
  if (!maxEdge || maxEdge <= 0 || file.type === 'image/gif' || typeof document === 'undefined') {
    return { blob: file, mimeType: file.type || 'image/png', compressed: false, width: null, height: null }
  }
  try {
    const img = await loadImageElement(file)
    const origW = img.naturalWidth || img.width
    const origH = img.naturalHeight || img.height
    const { width, height, scaled } = computeScaledDimensions(origW, origH, maxEdge)
    if (!scaled) {
      return { blob: file, mimeType: file.type || 'image/png', compressed: false, width: origW, height: origH }
    }
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return { blob: file, mimeType: file.type || 'image/png', compressed: false, width: origW, height: origH }
    }
    ctx.drawImage(img, 0, 0, width, height)

    const outputMime = (file.type === 'image/png' || file.type === 'image/webp' || file.type === 'image/jpeg')
      ? file.type
      : 'image/jpeg'
    const quality = outputMime === 'image/png' ? undefined : 0.9
    const resizedBlob = await new Promise((resolve) => canvas.toBlob(resolve, outputMime, quality))
    if (!resizedBlob) {
      return { blob: file, mimeType: file.type || 'image/png', compressed: false, width: origW, height: origH }
    }
    return {
      blob: resizedBlob,
      mimeType: resizedBlob.type || outputMime,
      compressed: true,
      width,
      height,
      originalWidth: origW,
      originalHeight: origH,
    }
  } catch {
    return { blob: file, mimeType: file.type || 'image/png', compressed: false, width: null, height: null }
  }
}

export async function createInputImageFromBlob(blob, name, meta = {}) {
  const mimeType = meta.mimeType || blob.type || 'image/png'
  const canUseObjectUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
  const base64 = canUseObjectUrl ? '' : await blobToBase64(blob)
  const previewUrl = canUseObjectUrl
    ? URL.createObjectURL(blob)
    : base64ToDataUrl(base64, mimeType)

  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    blob,
    base64,
    mimeType,
    name: name || `image.${getExtFromMime(mimeType)}`,
    size: blob.size,
    previewUrl,
    width: meta.width ?? null,
    height: meta.height ?? null,
    compressed: Boolean(meta.compressed),
    customPrompt: '',
  }
}

export async function prepareUploadImage(file, options = {}) {
  const maxEdge = Number(options.maxEdge) || 0
  const prepared = await resizeImageBlobIfNeeded(file, maxEdge)
  return createInputImageFromBlob(prepared.blob, file.name, prepared)
}

export async function prepareUploadImagesBatch(files, options = {}) {
  const list = Array.from(files || []).filter(f => f && typeof f.type === 'string' && f.type.startsWith('image/'))
  const total = list.length
  if (!total) return { uploaded: [], compressedCount: 0, failedCount: 0 }

  const maxEdge = Number(options.maxEdge) || 0
  const concurrency = Math.min(6, Math.max(1, Number(options.concurrency) || 4))
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null

  const results = new Array(total).fill(null)
  let nextIdx = 0
  let done = 0
  let compressedCount = 0
  let failedCount = 0

  if (onProgress) onProgress({ done: 0, total })

  async function worker() {
    while (nextIdx < total) {
      const idx = nextIdx++
      const file = list[idx]
      try {
        const item = await prepareUploadImage(file, { maxEdge })
        results[idx] = item
        if (item.compressed) compressedCount++
      } catch {
        failedCount++
      } finally {
        done++
        if (onProgress) onProgress({ done, total })
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, total) }, () => worker())
  await Promise.all(workers)

  return {
    uploaded: results.filter(Boolean),
    compressedCount,
    failedCount,
  }
}

export function base64ToBlob(base64, mimeType) {
  const byteChars = atob(base64)
  const bytes = new Uint8Array(byteChars.length)
  for (let i = 0; i < byteChars.length; i++) {
    bytes[i] = byteChars.charCodeAt(i)
  }
  return new Blob([bytes], { type: mimeType })
}

export function base64ToDataUrl(base64, mimeType) {
  return `data:${mimeType};base64,${base64}`
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  const timer = setTimeout(() => URL.revokeObjectURL(url), 10000)
  if (typeof timer === 'object' && typeof timer?.unref === 'function') timer.unref()
}

export function getExtFromMime(mimeType) {
  const map = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
    'image/bmp': 'bmp',
  }
  return map[mimeType] || 'png'
}

const IMAGE_EXT_PATTERN = /\.(png|jpe?g|webp|gif|svg|bmp)(?=$| \((?:重试|Retry)\)$)/i

export function buildDownloadFilename(rawName, mimeType) {
  const ext = getExtFromMime(mimeType)
  let name = String(rawName || '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
  name = name.replace(IMAGE_EXT_PATTERN, '').trim()
  if (!name) name = 'result'
  return `${name}.${ext}`
}

export function dedupeFilename(filename, usedNames) {
  const key = filename.toLowerCase()
  if (!usedNames.has(key)) {
    usedNames.add(key)
    return filename
  }
  const dotIdx = filename.lastIndexOf('.')
  const stem = dotIdx > 0 ? filename.slice(0, dotIdx) : filename
  const ext = dotIdx > 0 ? filename.slice(dotIdx) : ''
  let index = 2
  while (true) {
    const candidate = `${stem} (${index})${ext}`
    const candidateKey = candidate.toLowerCase()
    if (!usedNames.has(candidateKey)) {
      usedNames.add(candidateKey)
      return candidate
    }
    index++
  }
}

const COMMON_ASPECT_RATIOS = [
  [1, 1],
  [16, 9],
  [9, 16],
  [4, 3],
  [3, 4],
  [3, 2],
  [2, 3],
  [5, 4],
  [4, 5],
  [16, 10],
  [10, 16],
  [21, 9],
  [9, 21],
  [2, 1],
  [1, 2],
]

function gcd(a, b) {
  let x = Math.abs(Math.round(a))
  let y = Math.abs(Math.round(b))
  while (y) {
    const t = x % y
    x = y
    y = t
  }
  return x || 1
}

export function formatAspectRatio(width, height) {
  const w = Number(width)
  const h = Number(height)
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return ''

  const actual = w / h
  let bestCommon = null
  let bestCommonErr = Infinity
  for (const [rw, rh] of COMMON_ASPECT_RATIOS) {
    const err = Math.abs(actual - rw / rh) / (rw / rh)
    if (err <= 0.015 && err < bestCommonErr) {
      bestCommon = `${rw}:${rh}`
      bestCommonErr = err
    }
  }
  if (bestCommon) return bestCommon

  const iw = Math.round(w)
  const ih = Math.round(h)
  const d = gcd(iw, ih)
  const exactW = iw / d
  const exactH = ih / d
  if (exactW <= 16 && exactH <= 16) return `${exactW}:${exactH}`

  let bestNum = exactW
  let bestDen = exactH
  let bestErr = Infinity
  for (let den = 1; den <= 16; den++) {
    const num = Math.max(1, Math.round(actual * den))
    const err = Math.abs(actual - num / den) / actual
    if (err < bestErr) {
      bestErr = err
      const g = gcd(num, den)
      bestNum = num / g
      bestDen = den / g
    }
  }
  return `${bestNum}:${bestDen}`
}
