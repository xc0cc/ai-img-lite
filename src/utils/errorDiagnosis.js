export const FAILURE_CATEGORIES = {
  rate_limit: {
    key: 'rate_limit',
    label: '限流',
    hint: '建议降低并发数，或开启异常自动重试后稍等再试',
  },
  gateway: {
    key: 'gateway',
    label: '服务波动',
    hint: '供应商网关繁忙或不稳定，建议稍后重试或避开高峰期',
  },
  auth: {
    key: 'auth',
    label: '鉴权/额度',
    hint: '请检查 API Key 是否有效、权限足够或账户余额充足',
  },
  safety: {
    key: 'safety',
    label: '安全拦截',
    hint: '模型拒绝了当前提示词或图片内容，建议调整描述词后重试',
  },
  timeout: {
    key: 'timeout',
    label: '超时',
    hint: '可在 API 高级设置调大请求超时时间，或开启上传前缩边',
  },
  network: {
    key: 'network',
    label: '网络/跨域',
    hint: '请检查网络连接、Base URL 或服务商是否开启浏览器 CORS',
  },
  bad_request: {
    key: 'bad_request',
    label: '参数不兼容',
    hint: '请检查模型对应的 Images/Chat 接口模式，以及尺寸/画质预设',
  },
  cancelled: {
    key: 'cancelled',
    label: '已取消',
    hint: '任务已手动取消或中断，可随时重新发起',
  },
  other: {
    key: 'other',
    label: '其他错误',
    hint: '可展开底部请求记录查看完整返回信息',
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

  if (raw === '已取消' || /已中断|页面刷新中断/.test(raw)) {
    return { ...FAILURE_CATEGORIES.cancelled, code }
  }
  if (code === 429 || /rate.?limit|too many requests|限流/.test(lower)) {
    return { ...FAILURE_CATEGORIES.rate_limit, code: code ?? 429 }
  }
  if (code === 408 || /超时|timeout|timed out/.test(lower)) {
    return { ...FAILURE_CATEGORIES.timeout, code: code ?? 408 }
  }
  if (code === 401 || code === 403 || code === 402 || /unauthorized|invalid.?api.?key|insufficient.?quota|balance|余额|额度|认证失败/.test(lower)) {
    return { ...FAILURE_CATEGORIES.auth, code }
  }
  if (
    /模型仅返回文本|model returned text only|safety|content.?policy|moderation|blocked|prohibited|nsfw|inappropriate|cannot generate|can't generate|violat/.test(lower)
  ) {
    return { ...FAILURE_CATEGORIES.safety, code }
  }
  if ((code != null && code >= 500) || /bad gateway|service unavailable|gateway timeout|internal server error|overloaded/.test(lower)) {
    return { ...FAILURE_CATEGORIES.gateway, code }
  }
  if (code === 0 || /网络请求失败|failed to fetch|networkerror|cors|非 json 响应/.test(lower)) {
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
