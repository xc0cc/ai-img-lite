import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diagnoseError, summarizeFailures } from '../src/utils/errorDiagnosis.js'

test('diagnoseError classifies common provider and model failure modes', () => {
  assert.equal(diagnoseError('API error 429: 重试耗尽 (10 次)').key, 'rate_limit')
  assert.equal(diagnoseError('API error 502: Bad Gateway').key, 'gateway')
  assert.equal(diagnoseError('API error 401: invalid api key').key, 'auth')
  assert.equal(diagnoseError('模型仅返回文本：Safety policy blocked').key, 'safety')
  assert.equal(diagnoseError('API error 408: 请求超时').key, 'timeout')
  assert.equal(diagnoseError('API error 0: 网络请求失败').key, 'network')
  assert.equal(diagnoseError('API error 400: invalid size parameter').key, 'bad_request')
  assert.equal(diagnoseError('已取消').key, 'cancelled')
})

test('summarizeFailures counts and sorts failed items while ignoring successes and retrying items', () => {
  const summary = summarizeFailures([
    { id: '1', success: true },
    { id: '2', success: false, retrying: true, error: '请求中...' },
    { id: '3', success: false, statusCode: 429, error: 'API error 429: rate limit' },
    { id: '4', success: false, statusCode: 429, error: 'API error 429: too many requests' },
    { id: '5', success: false, error: '模型仅返回文本：blocked by safety' },
  ])
  assert.equal(summary.totalFailed, 3)
  assert.equal(summary.items.length, 2)
  assert.equal(summary.items[0].key, 'rate_limit')
  assert.equal(summary.items[0].count, 2)
  assert.equal(summary.items[1].key, 'safety')
  assert.equal(summary.items[1].count, 1)
  assert.ok(summary.primaryHint.includes('并发'))
})
