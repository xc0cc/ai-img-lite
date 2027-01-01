import { t } from '../i18n/index.js'

export const FAILURE_CATEGORIES = {
  rate_limit: {
    key: 'rate_limit',
    get label() { return t('error.rate_limit.label') },
    get hint() { return t('error.rate_limit.hint') },
  },
  gateway: {
    key: 'gateway',
    get label() { return t('error.gateway.label') },
    get hint() { return t('error.gateway.hint') },
  },
  auth: {
    key: 'auth',
    get label() { return t('error.auth.label') },
    get hint() { return t('error.auth.hint') },
  },
  safety: {
    key: 'safety',
    get label() { return t('error.safety.label') },
    get hint() { return t('error.safety.hint') },
  },
  timeout: {
    key: 'timeout',
    get label() { return t('error.timeout.label') },
    get hint() { return t('error.timeout.hint') },
  },
  network: {
    key: 'network',
    get label() { return t('error.network.label') },
    get hint() { return t('error.network.hint') },
  },
  bad_request: {
    key: 'bad_request',
    get label() { return t('error.bad_request.label') },
    get hint() { return t('error.bad_request.hint') },
  },
  cancelled: {
    key: 'cancelled',
    get label() { return t('error.cancelled.label') },
    get hint() { return t('error.cancelled.hint') },
  },
  other: {
    key: 'other',
    get label() { return t('error.other.label') },
    get hint() { return t('error.other.hint') },
  },
}

function extractStatusCode(errorMsg, explicitCode) {
  if (typeof explicitCode === 'number' && Number.isFinite(explicitCode)) return explicitCode
  const m = String(errorMsg || '').match(/API error (\d+)/i)
  if (m) return parseInt(m[1], 10)
  return null
}

export function diagnoseError(errorMsg, explicitStatusCode = null) {
  const raw = String(errorMsg || '').trim()
  const lower = raw.toLowerCase()
  const code = extractStatusCode(raw, explicitStatusCode)

  if (/^(?:已取消|cancelled|canceled)$|已中断|页面刷新中断|interrupted|page refresh/i.test(raw)) {
    return { ...FAILURE_CATEGORIES.cancelled, code }
  }
  if (code === 429 || /rate.?limit|too many requests|限流/.test(lower)) {
    return { ...FAILURE_CATEGORIES.rate_limit, code: code ?? 429 }
  }
  if (code === 408 || /超时|timeout|timed out/.test(lower)) {
    return { ...FAILURE_CATEGORIES.timeout, code: code ?? 408 }
  }
  if (code === 401 || code === 403 || code === 402 || /unauthorized|invalid.?api.?key|insufficient.?quota|balance|auth failed|余额|额度|认证失败|鉴权失败/.test(lower)) {
    return { ...FAILURE_CATEGORIES.auth, code }
  }
  if (
    /模型仅返回文本|仅返回文本|model returned text only|text only|safety|content.?policy|moderation|blocked|prohibited|nsfw|inappropriate|cannot generate|can't generate|violat/.test(lower)
  ) {
    return { ...FAILURE_CATEGORIES.safety, code }
  }
  if ((code != null && code >= 500) || /bad gateway|service unavailable|gateway timeout|internal server error|overloaded/.test(lower)) {
    return { ...FAILURE_CATEGORIES.gateway, code }
  }
  if (code === 0 || /网络请求失败|network request failed|failed to fetch|networkerror|cors|非 json 响应|non-json response/.test(lower)) {
    return { ...FAILURE_CATEGORIES.network, code }
  }
  if (code === 400 || code === 404 || code === 422 || /invalid|unsupported|not found|size|quality|model/.test(lower)) {
    return { ...FAILURE_CATEGORIES.bad_request, code }
  }
  return { ...FAILURE_CATEGORIES.other, code }
}

export function summarizeFailures(results = []) {
  const counts = new Map()
  let totalFailed = 0
  for (const r of results) {
    if (!r || r.success || r.retrying) continue
    totalFailed++
    const diag = diagnoseError(r.error, r.statusCode)
    const existing = counts.get(diag.key)
    if (existing) {
      existing.count++
    } else {
      counts.set(diag.key, { ...diag, count: 1 })
    }
  }
  const items = Array.from(counts.values()).sort((a, b) => b.count - a.count)
  const primary = items[0] || null
  return {
    totalFailed,
    items,
    primaryHint: primary ? primary.hint : '',
  }
}
