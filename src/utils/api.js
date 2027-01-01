import { DEFAULT_RETRY_RULES, normalizeRetryRules, resolveOpenAiPixelSize } from './apiCatalog.js'
import { createCancelError, isCancelError, t } from '../i18n/index.js'

const DEFAULT_BASE_URL = 'https://api.openai.com'
const DEFAULT_MODEL = 'gpt-image-2'
const DEFAULT_TIMEOUT_MS = 120000
const MAX_RETRY_AFTER_MS = 60000
const NON_RETRYABLE_AUTH_STATUSES = new Set([401, 402, 403])

function shouldRetryStatus(status, rules) {
  if (NON_RETRYABLE_AUTH_STATUSES.has(status)) return false
  if (status === 429) return rules.rateLimit
  if (status === 502 || status === 503 || status === 504) return rules.gateway
  if (status === 500) return rules.server500
  if (status === 408) return rules.networkTimeout
  if (status === 400) return rules.badRequest400
  return rules.other
}

export function normalizeApiBaseUrl(baseUrl) {
  const raw = baseUrl != null && String(baseUrl).trim() ? String(baseUrl).trim() : DEFAULT_BASE_URL
  return raw.replace(/\/+$/, '').replace(/\/v1$/i, '')
}

export function detectImageMimeType(base64, url, fallback = 'image/png') {
  if (typeof base64 === 'string' && base64.length >= 2) {
    const clean = base64.trimStart()
    if (clean.startsWith('/9j/')) return 'image/jpeg'
    if (clean.startsWith('iVBORw0KGgo')) return 'image/png'
    if (clean.startsWith('R0lGOD')) return 'image/gif'
    if (clean.startsWith('UklGR')) return 'image/webp'
    if (clean.startsWith('Qk')) return 'image/bmp'
    if (clean.startsWith('PHN2Zw') || clean.startsWith('PD94bWw')) return 'image/svg+xml'
  }
  if (typeof url === 'string' && url) {
    const cleanUrl = url.split('#')[0].split('?')[0].toLowerCase()
    const match = cleanUrl.match(/\.([a-z0-9]+)$/)
    if (match) {
      const extMap = {
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        png: 'image/png',
        webp: 'image/webp',
        gif: 'image/gif',
        svg: 'image/svg+xml',
        bmp: 'image/bmp',
      }
      if (extMap[match[1]]) return extMap[match[1]]
    }
  }
  return fallback
}

function formatToMime(outputFormat) {
  const map = {
    png: 'image/png',
    webp: 'image/webp',
    jpeg: 'image/jpeg',
    jpg: 'image/jpeg',
    svg: 'image/svg+xml',
    gif: 'image/gif',
  }
  return map[String(outputFormat || '').toLowerCase()] || 'image/png'
}

// Mask API key patterns and explicit active key in error text to prevent key leakage to UI/logs/CSV
const KEY_PATTERN = /sk-[a-zA-Z0-9_-]{10,}/g
const GOOGLE_KEY_PATTERN = /AIza[0-9A-Za-z_-]{20,}/g
const BEARER_PATTERN = /(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi
export function sanitizeErrorBody(text, apiKey = '') {
  if (typeof text !== 'string') return text
  let out = text
  const cleanKey = typeof apiKey === 'string' ? apiKey.trim() : ''
  if (cleanKey.length >= 6) {
    out = out.split(cleanKey).join('***')
  }
  return out
    .replace(KEY_PATTERN, 'sk-***')
    .replace(GOOGLE_KEY_PATTERN, 'AIza***')
    .replace(BEARER_PATTERN, '$1***')
}

export function resolveImageRequestOptions(settings = {}, fallbackSize) {
  const preset = settings.imageParamPreset || 'none'
  const cleanFallback = fallbackSize && fallbackSize !== 'auto' ? fallbackSize : undefined

  if (preset === 'openai') {
    const size = settings.openaiSize && settings.openaiSize !== 'auto'
      ? resolveOpenAiPixelSize(settings.openaiSize, settings.openaiResolution)
      : cleanFallback
    const quality = settings.openaiQuality && settings.openaiQuality !== 'auto'
      ? settings.openaiQuality
      : undefined
    const background = settings.openaiBackground && settings.openaiBackground !== 'auto'
      ? settings.openaiBackground
      : undefined
    const outputFormat = settings.openaiOutputFormat && settings.openaiOutputFormat !== 'auto'
      ? settings.openaiOutputFormat
      : undefined
    const compressionRaw = Number(settings.openaiOutputCompression)
    const outputCompression = (
      (outputFormat === 'webp' || outputFormat === 'jpeg')
      && Number.isFinite(compressionRaw)
      && compressionRaw >= 0
      && compressionRaw < 100
    )
      ? Math.round(compressionRaw)
      : undefined
    const moderation = settings.openaiModeration && settings.openaiModeration !== 'auto'
      ? settings.openaiModeration
      : undefined
    return {
      ...(size ? { size } : {}),
      ...(quality ? { quality } : {}),
      ...(background ? { background } : {}),
      ...(outputFormat ? { outputFormat } : {}),
      ...(outputCompression !== undefined ? { outputCompression } : {}),
      ...(moderation ? { moderation } : {}),
    }
  }

  if (preset === 'google') {
    const aspectRatio = settings.googleAspectRatio && settings.googleAspectRatio !== 'auto'
      ? settings.googleAspectRatio
      : undefined
    const imageSize = settings.googleImageSize && settings.googleImageSize !== 'auto'
      ? settings.googleImageSize
      : undefined
    return {
      ...(aspectRatio ? { aspectRatio } : {}),
      ...(imageSize ? { imageSize } : {}),
    }
  }

  return cleanFallback ? { size: cleanFallback } : {}
}

function appendImagePromptHints(userPrompt, options = {}, defaultPrompt = '') {
  const size = options.size && options.size !== 'auto' ? options.size : ''
  const quality = options.quality && options.quality !== 'auto' ? options.quality : ''
  const aspectRatio = options.aspectRatio && options.aspectRatio !== 'auto' ? options.aspectRatio : ''
  const imageSize = options.imageSize && options.imageSize !== 'auto' ? options.imageSize : ''

  if (!size && !quality && !aspectRatio && !imageSize) {
    return userPrompt
  }

  // 保持向后兼容：仅传 size 时保留既有提示文案
  if (size && !quality && !aspectRatio && !imageSize) {
    const base = userPrompt || defaultPrompt
    return base ? `${base}\n\nOutput image size: ${size}.` : `Output image size: ${size}.`
  }

  const parts = []
  if (aspectRatio) parts.push(`aspect ratio ${aspectRatio}`)
  if (imageSize) parts.push(`resolution ${imageSize}`)
  if (size) parts.push(`size ${size}`)
  if (quality) parts.push(`quality ${quality}`)
  const hint = `Output requirements: ${parts.join(', ')}.`
  const base = (userPrompt || defaultPrompt).trim()
  return base ? `${base}\n\n${hint}` : hint
}

function normalizeInputImagesList(base64OrImages, mimeType) {
  if (Array.isArray(base64OrImages)) {
    return base64OrImages
      .filter(item => item && item.base64)
      .map((item, idx) => ({
        base64: item.base64,
        mimeType: item.mimeType || 'image/png',
        name: item.name || `image-${idx + 1}`,
      }))
  }
  if (base64OrImages && mimeType) {
    return [{ base64: base64OrImages, mimeType, name: 'image' }]
  }
  return []
}

export function createApiClient(
  baseUrl,
  apiKey,
  model,
  apiMode = 'images',
  retry429 = true,
  retryCount = 10,
  onRetry,
  retryDelayMs = 2000,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  retryRules = null
) {
  const url = normalizeApiBaseUrl(baseUrl)
  const m = model || DEFAULT_MODEL
  const rules = normalizeRetryRules(retryRules || DEFAULT_RETRY_RULES)

  return {
    processImage(base64Image, mimeType, systemPrompt, userPrompt, signal, options = {}) {
      const inputImages = normalizeInputImagesList(base64Image, mimeType)
      if (apiMode === 'images') {
        return processImagesApi(url, apiKey, m, inputImages, systemPrompt, userPrompt, retry429, retryCount, signal, onRetry, retryDelayMs, timeoutMs, options, rules)
      }
      const hintedPrompt = appendImagePromptHints(userPrompt, options, '')
      return processChatApi(url, apiKey, m, inputImages, systemPrompt, hintedPrompt, retry429, retryCount, signal, onRetry, retryDelayMs, timeoutMs, rules, options)
    },
    processImages(imagesList, systemPrompt, userPrompt, signal, options = {}) {
      const inputImages = normalizeInputImagesList(imagesList, null)
      if (apiMode === 'images') {
        return processImagesApi(url, apiKey, m, inputImages, systemPrompt, userPrompt, retry429, retryCount, signal, onRetry, retryDelayMs, timeoutMs, options, rules)
      }
      const hintedPrompt = appendImagePromptHints(userPrompt, options, '')
      return processChatApi(url, apiKey, m, inputImages, systemPrompt, hintedPrompt, retry429, retryCount, signal, onRetry, retryDelayMs, timeoutMs, rules, options)
    },
    generateImage(systemPrompt, userPrompt, signal, options = {}) {
      if (apiMode === 'images') {
        return generateImagesApi(url, apiKey, m, systemPrompt, userPrompt, options, retry429, retryCount, signal, onRetry, retryDelayMs, timeoutMs, rules)
      }
      const hintedPrompt = appendImagePromptHints(userPrompt, options, 'Generate an image.')
      return processChatApi(url, apiKey, m, [], systemPrompt, hintedPrompt, retry429, retryCount, signal, onRetry, retryDelayMs, timeoutMs, rules)
    }
  }
}

export async function testApiConnection(baseUrl, apiKey, signal, timeoutMs = 15000) {
  const url = normalizeApiBaseUrl(baseUrl)
  const start = Date.now()
  try {
    const res = await fetchWithTimeout(`${url}/v1/models`, {
      method: 'GET',
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    }, timeoutMs, signal)
    const latencyMs = Date.now() - start

    if (res.ok) {
      let modelCount = null
      try {
        const payload = await res.json()
        const items = Array.isArray(payload?.data) ? payload.data : (Array.isArray(payload) ? payload : null)
        if (items) modelCount = items.length
      } catch { /* ignore non-json 200 */ }
      return {
        ok: true,
        status: res.status,
        latencyMs,
        modelCount,
        message: modelCount != null
          ? t('api.connOkWithModels', { ms: latencyMs, count: modelCount })
          : t('api.connOk', { ms: latencyMs }),
      }
    }

    const detail = sanitizeErrorBody(await res.text().catch(() => ''), apiKey)
    let message
    if (res.status === 401 || res.status === 403) {
      message = t('api.connAuthFail', { status: res.status })
    } else if (res.status === 404) {
      message = t('api.connNotFound')
    } else if (res.status === 429) {
      message = t('api.connRateLimit')
    } else if (res.status >= 500) {
      message = t('api.connServerError', { status: res.status })
    } else {
      const detailSuffix = detail ? `: ${detail.slice(0, 100)}` : ''
      message = t('api.connUnexpected', { status: res.status, detail: detailSuffix })
    }
    return { ok: false, status: res.status, latencyMs, modelCount: null, message }
  } catch (e) {
    const latencyMs = Date.now() - start
    if (e?.isTimeout) {
      return {
        ok: false,
        status: 408,
        latencyMs,
        modelCount: null,
        message: t('api.connTimeout', { sec: Math.max(1, Math.round(timeoutMs / 1000)) }),
      }
    }
    if (isCancelError(e)) {
      throw createCancelError()
    }
    if (e instanceof TypeError) {
      return {
        ok: false,
        status: 0,
        latencyMs,
        modelCount: null,
        message: t('api.connNetwork'),
      }
    }
    return {
      ok: false,
      status: 0,
      latencyMs,
      modelCount: null,
      message: sanitizeErrorBody(t('api.connFailed', { error: e?.message || t('common.unknownError') }), apiKey),
    }
  }
}

function sleep(ms, signal) {
  if (signal?.aborted) {
    return Promise.reject(createCancelError())
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(createCancelError())
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true })
    }
  })
}

function parseRetryAfterMs(headerValue) {
  if (!headerValue) return null
  const raw = String(headerValue).trim()
  if (!raw) return null
  const seconds = Number(raw)
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(Math.round(seconds * 1000), MAX_RETRY_AFTER_MS)
  }
  const dateMs = Date.parse(raw)
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now()
    if (delta > 0) return Math.min(delta, MAX_RETRY_AFTER_MS)
  }
  return null
}

function computeRetryDelay(baseDelay, retryAfterMs) {
  if (retryAfterMs != null && retryAfterMs > 0) return retryAfterMs
  return Math.max(1, Math.round(baseDelay * (0.75 + Math.random() * 0.5)))
}

async function fetchWithTimeout(url, options, timeoutMs, externalSignal) {
  if (externalSignal?.aborted) throw createCancelError()
  const useTimeout = typeof timeoutMs === 'number' && timeoutMs > 0
  if (!useTimeout) {
    return fetch(url, { ...options, signal: externalSignal })
  }

  const controller = new AbortController()
  let timedOut = false
  const onExternalAbort = () => controller.abort()
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true })
  }
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } catch (e) {
    if (timedOut) {
      const err = new Error(t('api.reqTimeout'))
      err.isTimeout = true
      throw err
    }
    if (externalSignal?.aborted) throw createCancelError()
    throw e
  } finally {
    clearTimeout(timer)
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort)
    }
  }
}

function normalizeMaxRetries(value) {
  const num = Number(value)
  if (!Number.isFinite(num) || num < 0) return 0
  return Math.min(30, Math.round(num))
}

function makeNoImageError(message) {
  const err = new Error(message)
  err.isNoImage = true
  return err
}

async function parseJsonResponse(res, apiKey = '') {
  const raw = await res.text()
  try {
    return JSON.parse(raw)
  } catch {
    const snippet = sanitizeErrorBody(raw.replace(/\s+/g, ' ').trim().slice(0, 120), apiKey)
    throw makeNoImageError(
      t('api.nonJsonResp', { status: res.status || 200, snippet: snippet ? `: ${snippet}` : '' })
    )
  }
}

async function fetchWithRetry(doFetch, retry429, maxRetries, signal, onRetry, retryDelayMs = 2000, apiKey = '', retryRules = null, parseResponse = null) {
  const limit = normalizeMaxRetries(maxRetries)
  const rules = normalizeRetryRules(retryRules || DEFAULT_RETRY_RULES)
  let delay = retryDelayMs
  let count = 0
  while (true) {
    if (signal?.aborted) throw createCancelError()

    let res
    try {
      res = await doFetch()
    } catch (e) {
      if (e?.isTimeout) {
        if (!retry429 || !rules.networkTimeout || count >= limit) {
          throw new Error(retry429 && rules.networkTimeout && limit > 0
            ? t('api.timeoutRetried', { limit })
            : t('api.timeoutNoRetry'))
        }
        count++
        if (onRetry) onRetry(408, count)
        await sleep(computeRetryDelay(delay, null), signal)
        delay = Math.min(delay * 2, 30000)
        continue
      }
      if (e instanceof DOMException && e.name === 'AbortError') {
        throw createCancelError()
      }
      // Network errors (Failed to fetch / NetworkError) — respect retry429 toggle & rule
      if (e instanceof TypeError && !isCancelError(e)) {
        if (!retry429 || !rules.networkTimeout || count >= limit) {
          throw new Error(retry429 && rules.networkTimeout && limit > 0
            ? t('api.networkRetried', { limit })
            : t('api.networkNoRetry'))
        }
        count++
        if (onRetry) onRetry(0, count)
        await sleep(computeRetryDelay(delay, null), signal)
        delay = Math.min(delay * 2, 30000)
        continue
      }
      throw e
    }

    if (res.ok) {
      if (!parseResponse) return res
      try {
        return await parseResponse(res)
      } catch (e) {
        if (e?.isNoImage && retry429 && rules.noImage) {
          if (count >= limit) {
            throw new Error(limit > 0 ? t('api.retriedSuffix', { msg: e.message, limit }) : e.message)
          }
          count++
          if (onRetry) onRetry(res.status || 200, count)
          await sleep(computeRetryDelay(delay, null), signal)
          delay = Math.min(delay * 2, 30000)
          continue
        }
        throw e
      }
    }

    const errBody = await res.text()
    if (retry429 && shouldRetryStatus(res.status, rules)) {
      if (count >= limit) throw new Error(t('api.retriesExhausted', { status: res.status, limit }))
      const retryAfterMs = parseRetryAfterMs(res.headers?.get?.('retry-after'))
      count++
      if (onRetry) onRetry(res.status, count)
      await sleep(computeRetryDelay(delay, retryAfterMs), signal)
      delay = Math.min(delay * 2, 30000)
      continue
    }
    throw new Error(`API error ${res.status}: ${sanitizeErrorBody(errBody, apiKey)}`)
  }
}

async function processChatApi(url, apiKey, model, inputImages, systemPrompt, userPrompt, retry429, retryCount, signal, onRetry, retryDelayMs, timeoutMs, retryRules, options = {}) {
  const messages = []

  if (systemPrompt && systemPrompt.trim()) {
    messages.push({ role: 'system', content: systemPrompt.trim() })
  }

  const hasMaskOverlay = inputImages.length === 1 && Boolean(options?.maskOverlayBase64)
  const maskGuideText = '[Inpainting Mask Guide] The first image is the original image. The second image highlights the target region in semi-transparent red. Edit ONLY the red highlighted region according to the instruction while keeping all unhighlighted areas unchanged.'
  const effectiveUserPrompt = hasMaskOverlay
    ? (userPrompt && userPrompt.trim() ? `${userPrompt.trim()}\n\n${maskGuideText}` : maskGuideText)
    : (userPrompt && userPrompt.trim() ? userPrompt.trim() : '')

  const userContent = []
  if (effectiveUserPrompt) {
    userContent.push({ type: 'text', text: effectiveUserPrompt })
  }
  for (const img of inputImages) {
    if (img?.base64 && img?.mimeType) {
      userContent.push({
        type: 'image_url',
        image_url: { url: `data:${img.mimeType};base64,${img.base64}` }
      })
    }
  }
  if (hasMaskOverlay) {
    userContent.push({
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${options.maskOverlayBase64}` }
    })
  }
  if (!userContent.length) {
    userContent.push({ type: 'text', text: 'Generate an image.' })
  }
  messages.push({ role: 'user', content: userContent })

  return fetchWithRetry(
    () => fetchWithTimeout(`${url}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        ...(apiKey ? { 'Authorization': `Bearer ${apiKey}` } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model, messages }),
    }, timeoutMs, signal),
    retry429,
    retryCount,
    signal,
    onRetry,
    retryDelayMs,
    apiKey,
    retryRules,
    async (res) => {
      const data = await parseJsonResponse(res, apiKey)
      return parseChatResponse(data)
    }
  )
}

function base64ToBytes(base64) {
  const raw = atob(base64)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i)
  }
  return bytes
}

async function processImagesApi(url, apiKey, model, inputImages, systemPrompt, userPrompt, retry429, retryCount, signal, onRetry, retryDelayMs, timeoutMs, options = {}, retryRules = null) {
  const promptParts = []
  if (systemPrompt && systemPrompt.trim()) promptParts.push(systemPrompt.trim())
  if (userPrompt && userPrompt.trim()) promptParts.push(userPrompt.trim())
  if (options.aspectRatio && options.aspectRatio !== 'auto') {
    promptParts.push(`Aspect ratio: ${options.aspectRatio}.`)
  }
  const prompt = promptParts.join('\n') || 'Enhance this image'

  const form = new FormData()
  form.append('model', model)
  form.append('prompt', prompt)
  const fieldName = inputImages.length > 1 ? 'image[]' : 'image'
  inputImages.forEach((img, index) => {
    const ext = (img.mimeType || 'image/png').split('/')[1] || 'png'
    const imageBytes = base64ToBytes(img.base64)
    const imageBlob = new Blob([imageBytes], { type: img.mimeType || 'image/png' })
    const fileLabel = inputImages.length > 1 ? `image-${index + 1}.${ext}` : `image.${ext}`
    form.append(fieldName, imageBlob, fileLabel)
  })
  if (inputImages.length === 1 && options.maskBase64) {
    const maskBytes = base64ToBytes(options.maskBase64)
    form.append('mask', new Blob([maskBytes], { type: 'image/png' }), 'mask.png')
  }
  form.append('n', '1')
  const effectiveSize = (options.size && options.size !== 'auto')
    ? options.size
    : (options.imageSize && options.imageSize !== 'auto' ? options.imageSize : '')
  if (effectiveSize) form.append('size', effectiveSize)
  if (options.quality && options.quality !== 'auto') form.append('quality', options.quality)
  if (options.background && options.background !== 'auto') form.append('background', options.background)
  if (options.outputFormat && options.outputFormat !== 'auto') form.append('output_format', options.outputFormat)
  if (
    (options.outputFormat === 'webp' || options.outputFormat === 'jpeg')
    && typeof options.outputCompression === 'number'
    && options.outputCompression >= 0
    && options.outputCompression <= 100
  ) {
    form.append('output_compression', String(Math.round(options.outputCompression)))
  }
  if (options.moderation && options.moderation !== 'auto') form.append('moderation', options.moderation)

  return fetchWithRetry(
    () => fetchWithTimeout(`${url}/v1/images/edits`, {
      method: 'POST',
      headers: { ...(apiKey ? { 'Authorization': `Bearer ${apiKey}` } : {}) },
      body: form,
    }, timeoutMs, signal),
    retry429,
    retryCount,
    signal,
    onRetry,
    retryDelayMs,
    apiKey,
    retryRules,
    async (res) => {
      const data = await parseJsonResponse(res, apiKey)
      return parseImagesResponse(data, options.outputFormat)
    }
  )
}

async function generateImagesApi(url, apiKey, model, systemPrompt, userPrompt, options, retry429, retryCount, signal, onRetry, retryDelayMs, timeoutMs, retryRules = null) {
  const opts = typeof options === 'string' ? { size: options } : (options || {})
  const promptParts = []
  if (systemPrompt && systemPrompt.trim()) promptParts.push(systemPrompt.trim())
  if (userPrompt && userPrompt.trim()) promptParts.push(userPrompt.trim())
  if (opts.aspectRatio && opts.aspectRatio !== 'auto') {
    promptParts.push(`Aspect ratio: ${opts.aspectRatio}.`)
  }
  const prompt = promptParts.join('\n') || 'Generate an image.'
  const effectiveSize = (opts.size && opts.size !== 'auto')
    ? opts.size
    : (opts.imageSize && opts.imageSize !== 'auto' ? opts.imageSize : '')
  const effectiveQuality = opts.quality && opts.quality !== 'auto' ? opts.quality : ''
  const effectiveBackground = opts.background && opts.background !== 'auto' ? opts.background : ''
  const effectiveOutputFormat = opts.outputFormat && opts.outputFormat !== 'auto' ? opts.outputFormat : ''
  const effectiveOutputCompression = (
    (effectiveOutputFormat === 'webp' || effectiveOutputFormat === 'jpeg')
    && typeof opts.outputCompression === 'number'
    && opts.outputCompression >= 0
    && opts.outputCompression <= 100
  )
    ? Math.round(opts.outputCompression)
    : undefined
  const effectiveModeration = opts.moderation && opts.moderation !== 'auto' ? opts.moderation : ''

  return fetchWithRetry(
    () => fetchWithTimeout(`${url}/v1/images/generations`, {
      method: 'POST',
      headers: {
        ...(apiKey ? { 'Authorization': `Bearer ${apiKey}` } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        prompt,
        n: 1,
        ...(effectiveSize ? { size: effectiveSize } : {}),
        ...(effectiveQuality ? { quality: effectiveQuality } : {}),
        ...(effectiveBackground ? { background: effectiveBackground } : {}),
        ...(effectiveOutputFormat ? { output_format: effectiveOutputFormat } : {}),
        ...(effectiveOutputCompression !== undefined ? { output_compression: effectiveOutputCompression } : {}),
        ...(effectiveModeration ? { moderation: effectiveModeration } : {}),
      }),
    }, timeoutMs, signal),
    retry429,
    retryCount,
    signal,
    onRetry,
    retryDelayMs,
    apiKey,
    retryRules,
    async (res) => {
      const data = await parseJsonResponse(res, apiKey)
      return parseImagesResponse(data, effectiveOutputFormat)
    }
  )
}

function parseImagesResponse(data, expectedFormat) {
  const item = data.data?.[0]
  if (!item) throw makeNoImageError('No image in response')
  const fallbackMime = formatToMime(expectedFormat)

  if (item.b64_json) {
    return { mimeType: detectImageMimeType(item.b64_json, null, fallbackMime), base64: item.b64_json }
  }
  if (item.url) {
    return { mimeType: detectImageMimeType(null, item.url, fallbackMime), base64: null, url: item.url }
  }
  throw makeNoImageError('No image data in response')
}

function extractImageFromPart(part) {
  if (!part || typeof part !== 'object') return null

  const imageUrl = part.image_url?.url
    || (typeof part.image_url === 'string' ? part.image_url : '')
    || part.url
  if (typeof imageUrl === 'string' && imageUrl) {
    const m = imageUrl.match(/^data:([^;]+);base64,(.+)$/)
    if (m) return { mimeType: m[1], base64: m[2] }
    return { mimeType: detectImageMimeType(null, imageUrl), base64: null, url: imageUrl }
  }

  if (part.type === 'image' && part.source?.data) {
    return {
      mimeType: part.source.media_type || detectImageMimeType(part.source.data, null),
      base64: part.source.data,
    }
  }

  if (part.b64_json) {
    return {
      mimeType: part.mimeType || detectImageMimeType(part.b64_json, null),
      base64: part.b64_json,
    }
  }

  return null
}

function parseChatResponse(data) {
  const choice = data.choices?.[0]
  if (!choice) throw makeNoImageError('No response from model')

  const message = choice.message
  if (Array.isArray(message?.images)) {
    for (const part of message.images) {
      const found = extractImageFromPart(part)
      if (found) return found
    }
  }

  const content = message?.content
  if (!content) throw makeNoImageError('Empty response content')

  if (typeof content === 'string') {
    const dataMatch = content.match(/!\[.*?\]\(data:([^;]+);base64,([^)]+)\)/)
    if (dataMatch) {
      return { mimeType: dataMatch[1], base64: dataMatch[2] }
    }
    const urlMatch = content.match(/!\[.*?\]\((https?:\/\/[^)\s]+)\)/)
    if (urlMatch) {
      return { mimeType: detectImageMimeType(null, urlMatch[1]), base64: null, url: urlMatch[1] }
    }
    return { text: content }
  }

  if (Array.isArray(content)) {
    const textParts = []
    for (const part of content) {
      const found = extractImageFromPart(part)
      if (found) return found
      if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
        textParts.push(part.text.trim())
      }
    }
    if (textParts.length) {
      return { text: textParts.join('\n') }
    }
  }

  throw makeNoImageError('No image found in response')
}

function summarizeProbeError(err, apiKey = '') {
  const msg = String(err?.message || t('common.unknownError'))
  const codeMatch = msg.match(/API error (\d+)/)
  const statusCode = codeMatch ? parseInt(codeMatch[1], 10) : null
  if (statusCode === 401 || statusCode === 403) return { statusCode, message: t('api.probeAuthFail', { status: statusCode }) }
  if (statusCode === 404) return { statusCode, message: t('api.probeNotFound') }
  if (statusCode === 400) return { statusCode, message: t('api.probeBadRequest') }
  if (statusCode === 429) return { statusCode, message: t('api.probeRateLimit') }
  if (statusCode === 408) return { statusCode, message: t('api.probeTimeout') }
  if (statusCode === 0) return { statusCode, message: t('api.probeNetwork') }
  const clean = sanitizeErrorBody(msg.replace(/^API error \d+:\s*/i, '').replace(/\s+/g, ' ').trim(), apiKey)
  return { statusCode, message: clean.slice(0, 60) || t('api.probeCallFail') }
}

export async function probeModelApiModes(baseUrl, apiKey, model, signal, timeoutMs = 45000) {
  const url = normalizeApiBaseUrl(baseUrl)
  const m = model || DEFAULT_MODEL

  async function probeOne(runner) {
    const started = Date.now()
    try {
      const res = await runner()
      const latencyMs = Math.max(0, Date.now() - started)
      if (res?.base64 || res?.url) {
        return {
          ok: true,
          latencyMs,
          statusCode: 200,
          message: t('api.probeAvailable', { sec: (latencyMs / 1000).toFixed(1) }),
        }
      }
      if (res?.text) {
        return {
          ok: false,
          latencyMs,
          statusCode: 200,
          message: t('api.probeTextOnly'),
        }
      }
      return {
        ok: false,
        latencyMs,
        statusCode: 200,
        message: t('api.probeNoImage'),
      }
    } catch (e) {
      if (signal?.aborted || isCancelError(e)) {
        throw createCancelError()
      }
      const latencyMs = Math.max(0, Date.now() - started)
      const { statusCode, message } = summarizeProbeError(e, apiKey)
      return { ok: false, latencyMs, statusCode, message }
    }
  }

  const [images, chat] = await Promise.all([
    probeOne(() => generateImagesApi(url, apiKey, m, '', 'a simple red dot on white background', {}, false, 0, signal, null, 0, timeoutMs)),
    probeOne(() => processChatApi(url, apiKey, m, [], '', 'Generate a simple image of a red dot on white background.', false, 0, signal, null, 0, timeoutMs)),
  ])

  let recommendedMode = null
  if (images.ok && chat.ok) {
    recommendedMode = chat.latencyMs < images.latencyMs ? 'chat' : 'images'
  } else if (images.ok) {
    recommendedMode = 'images'
  } else if (chat.ok) {
    recommendedMode = 'chat'
  }

  return { model: m, images, chat, recommendedMode }
}
