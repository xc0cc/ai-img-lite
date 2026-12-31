import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { useImageProcessing } from '../src/composables/useImageProcessing.js'

const originalFetch = global.fetch

afterEach(() => {
  global.fetch = originalFetch
})

function jsonResponse(body) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function image(id) {
  return {
    id,
    name: `${id}.png`,
    base64: 'AA==',
    mimeType: 'image/png',
  }
}

const config = {
  baseUrl: 'https://api.example',
  apiKey: 'test-key',
  model: 'test-model',
  apiMode: 'images',
  retry429: false,
  retryCount: 0,
  concurrency: 2,
  systemPrompt: '',
  userPrompt: 'edit this',
}

test('processAll records results, logs, and final progress', async () => {
  global.fetch = async () => jsonResponse({ data: [{ b64_json: 'RESULT_BASE64' }] })

  const processor = useImageProcessing()
  const results = []
  await processor.processAll([image('one'), image('two')], config, result => results.push(result))

  assert.equal(processor.processing.value, false)
  assert.deepEqual(processor.progress.value, { current: 2, total: 2 })
  assert.equal(results.length, 2)
  assert.ok(results.every(result => result.success))
  assert.ok(results.every(result => typeof result.durationMs === 'number' && result.durationMs >= 0))
  assert.equal(processor.logs.length, 2)
  assert.ok(processor.logs.every(log => log.status === 'success'))
  assert.ok(processor.logs.every(log => typeof log.endTime === 'number' && typeof log.durationMs === 'number' && log.durationMs >= 0))
})

test('processAll supports text-to-image tasks', async () => {
  let requestUrl
  global.fetch = async (url) => {
    requestUrl = url
    return jsonResponse({ data: [{ b64_json: 'GENERATED_BASE64' }] })
  }

  const processor = useImageProcessing()
  const task = { id: 'generated-1', name: '生成图-01', mode: 'generate' }
  const results = []
  await processor.processAll([task], { ...config, userPrompt: 'a moonlit lake' }, result => results.push(result))

  assert.equal(requestUrl, 'https://api.example/v1/images/generations')
  assert.equal(results.length, 1)
  assert.equal(results[0].success, true)
  assert.equal(results[0].task.mode, 'generate')
  assert.deepEqual(processor.progress.value, { current: 1, total: 1 })
})

test('cancel aborts active requests and resets progress', async () => {
  let markStarted
  const started = new Promise(resolve => { markStarted = resolve })

  global.fetch = async (_url, options) => {
    markStarted()
    return new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        reject(new DOMException('Aborted', 'AbortError'))
      }, { once: true })
    })
  }

  const processor = useImageProcessing()
  const run = processor.processAll([image('one')], config, () => {})
  await started
  processor.cancel()
  await run

  assert.equal(processor.processing.value, false)
  assert.deepEqual(processor.progress.value, { current: 0, total: 0 })
  assert.equal(processor.logs[0].status, 'failed')
  assert.equal(processor.logs[0].error, '已取消')
})

test('retryImage succeeds cleanly after a previous batch cancel', async () => {
  let markStarted
  const started = new Promise(resolve => { markStarted = resolve })
  let attempt = 0

  global.fetch = async (_url, options) => {
    attempt++
    if (attempt === 1) {
      markStarted()
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'))
        }, { once: true })
      })
    }
    return jsonResponse({ data: [{ b64_json: 'RETRY_OK' }] })
  }

  const processor = useImageProcessing()
  const run = processor.processAll([image('one')], config, () => {})
  await started
  processor.cancel()
  await run

  const retryResults = []
  await processor.retryImage(image('one'), config, result => retryResults.push(result))

  assert.equal(processor.processing.value, false)
  assert.deepEqual(processor.progress.value, { current: 1, total: 1 })
  assert.equal(retryResults.length, 1)
  assert.equal(retryResults[0].success, true)
  assert.equal(retryResults[0].base64, 'RETRY_OK')
})

test('cancel during retryImage notifies cancelled result and resets progress', async () => {
  let markStarted
  const started = new Promise(resolve => { markStarted = resolve })

  global.fetch = async (_url, options) => {
    markStarted()
    return new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        reject(new DOMException('Aborted', 'AbortError'))
      }, { once: true })
    })
  }

  const processor = useImageProcessing()
  const retryResults = []
  const retryRun = processor.retryImage(image('one'), config, result => retryResults.push(result))
  await started
  processor.cancel()
  await retryRun

  assert.equal(processor.processing.value, false)
  assert.deepEqual(processor.progress.value, { current: 0, total: 0 })
  assert.equal(retryResults.length, 1)
  assert.equal(retryResults[0].success, false)
  assert.equal(retryResults[0].cancelled, true)
  assert.equal(retryResults[0].error, '已取消')
})

test('retryTasks retries multiple failed tasks concurrently and respects per-item config', async () => {
  const seenPrompts = []
  global.fetch = async (_url, options) => {
    seenPrompts.push(options.body.get('prompt'))
    return jsonResponse({ data: [{ b64_json: 'BATCH_RETRY_OK' }] })
  }

  const processor = useImageProcessing()
  const finished = []
  await processor.retryTasks(
    [
      { resultId: 'r1', task: image('one'), config: { userPrompt: 'prompt-1' } },
      { resultId: 'r2', task: image('two'), config: { userPrompt: 'prompt-2' } },
    ],
    { ...config, concurrency: 2 },
    (entry, result) => finished.push({ id: entry.resultId, ok: result.success })
  )

  assert.equal(processor.processing.value, false)
  assert.deepEqual(processor.progress.value, { current: 2, total: 2 })
  assert.equal(finished.length, 2)
  assert.ok(finished.every(item => item.ok))
  assert.deepEqual(seenPrompts.sort(), ['prompt-1', 'prompt-2'])
})

test('cancelling retryTasks notifies queued unstarted items so cards never stick in retrying', async () => {
  let markStarted
  const started = new Promise(resolve => { markStarted = resolve })

  global.fetch = async (_url, options) => {
    markStarted()
    return new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        reject(new DOMException('Aborted', 'AbortError'))
      }, { once: true })
    })
  }

  const processor = useImageProcessing()
  const finished = []
  const run = processor.retryTasks(
    [
      { resultId: 'r1', task: image('one') },
      { resultId: 'r2', task: image('two') },
      { resultId: 'r3', task: image('three') },
    ],
    { ...config, concurrency: 1 },
    (entry, result) => finished.push({ id: entry.resultId, cancelled: result.cancelled, error: result.error })
  )
  await started
  processor.cancel()
  await run

  assert.equal(processor.processing.value, false)
  assert.equal(finished.length, 3)
  assert.deepEqual(finished.map(f => f.id).sort(), ['r1', 'r2', 'r3'])
  assert.ok(finished.every(f => f.cancelled === true && f.error === '已取消'))
})

test('explicit imageOptions prevents generationSize fallback conflict and preserves model text refusal', async () => {
  const bodies = []
  global.fetch = async (_url, options) => {
    bodies.push(JSON.parse(options.body))
    return jsonResponse({ data: [{ b64_json: 'OK' }] })
  }

  const processor = useImageProcessing()
  await processor.processAll(
    [{ id: 'gen-google', name: '生成图-01', mode: 'generate' }],
    { ...config, generationSize: '1024x1024', imageOptions: { aspectRatio: '16:9' } },
    () => {}
  )
  assert.equal('size' in bodies[0], false)
  assert.match(bodies[0].prompt, /Aspect ratio: 16:9/)

  // Second run keeps previous logs instead of wiping history
  global.fetch = async () => jsonResponse({
    choices: [{ message: { content: 'Cannot generate due to policy.' } }],
  })
  const results = []
  await processor.processAll(
    [{ id: 'gen-refusal', name: '生成图-02', mode: 'generate' }],
    { ...config, apiMode: 'chat', generationSize: '1024x1024', imageOptions: {} },
    r => results.push(r)
  )
  assert.equal(processor.logs.length, 2)
  assert.equal(results[0].success, false)
  assert.match(results[0].error, /Cannot generate due to policy/)
})

test('processAll supports per-image custom prompt, multi-reference tasks, and exposes statusCode on error', async () => {
  const seen = []
  global.fetch = async (_url, options) => {
    seen.push({
      prompt: options.body.get('prompt'),
      singleCount: options.body.getAll('image').length,
      multiCount: options.body.getAll('image[]').length,
    })
    if (seen.length === 3) {
      return new Response('rate limit', { status: 429 })
    }
    return jsonResponse({ data: [{ b64_json: 'OK' }] })
  }

  const processor = useImageProcessing()
  const results = []
  await processor.processAll(
    [
      { ...image('a'), mode: 'edit', userPrompt: 'override for a' },
      {
        id: 'multi-1',
        name: '多图参考',
        mode: 'edit',
        userPrompt: 'blend two refs',
        referenceImages: [
          { id: 'r1', base64: 'AA==', mimeType: 'image/png', name: '1.png' },
          { id: 'r2', base64: 'AQ==', mimeType: 'image/png', name: '2.png' },
        ],
      },
      { ...image('c'), mode: 'edit' },
    ],
    { ...config, concurrency: 1, userPrompt: 'global fallback prompt' },
    r => results.push(r)
  )

  assert.equal(seen[0].prompt, 'override for a')
  assert.equal(seen[0].singleCount, 1)
  assert.equal(seen[1].prompt, 'blend two refs')
  assert.equal(seen[1].multiCount, 2)
  assert.equal(seen[2].prompt, 'global fallback prompt')
  assert.equal(results[2].success, false)
  assert.equal(results[2].statusCode, 429)
})

test('processAll lazily encodes blob-only single and multi-reference tasks without mutating originals', async () => {
  const seen = []
  global.fetch = async (_url, options) => {
    seen.push({
      singleCount: options.body.getAll('image').length,
      multiCount: options.body.getAll('image[]').length,
    })
    return jsonResponse({ data: [{ b64_json: 'OK' }] })
  }

  const singleBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
  const refBlob1 = new Blob([new Uint8Array([4, 5])], { type: 'image/png' })
  const refBlob2 = new Blob([new Uint8Array([6, 7])], { type: 'image/png' })
  const singleTask = { id: 'blob-single', name: 's.png', mode: 'edit', mimeType: 'image/png', blob: singleBlob, base64: '' }
  const ref1 = { id: 'rb1', name: '1.png', mimeType: 'image/png', blob: refBlob1, base64: '' }
  const ref2 = { id: 'rb2', name: '2.png', mimeType: 'image/png', blob: refBlob2, base64: '' }
  const multiTask = { id: 'blob-multi', name: 'm.png', mode: 'edit', referenceImages: [ref1, ref2] }

  const processor = useImageProcessing()
  const results = []
  await processor.processAll(
    [singleTask, multiTask],
    { ...config, concurrency: 1 },
    r => results.push(r)
  )

  assert.equal(results.length, 2)
  assert.equal(results[0].success, true)
  assert.equal(results[1].success, true)
  assert.equal(seen[0].singleCount, 1)
  assert.equal(seen[1].multiCount, 2)
  // 原任务对象不应被回写常驻 base64
  assert.equal(singleTask.base64, '')
  assert.equal(ref1.base64, '')
  assert.equal(ref2.base64, '')
})

test('processAll respects maskKeepRatio by omitting forced size by default and keeping it when disabled', async () => {
  const seen = []
  global.fetch = async (_url, options) => {
    seen.push({
      size: options.body.get('size'),
      hasMask: Boolean(options.body.get('mask')),
      quality: options.body.get('quality'),
    })
    return jsonResponse({ data: [{ b64_json: 'OK' }] })
  }

  const maskBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
  const processor = useImageProcessing()
  await processor.processAll(
    [
      { ...image('m-keep'), mode: 'edit', maskBlob },
      { ...image('m-override'), mode: 'edit', maskBlob, maskKeepRatio: false },
    ],
    { ...config, concurrency: 1, imageOptions: { size: '3840x2160', quality: 'high' } },
    () => {}
  )

  assert.equal(seen[0].hasMask, true)
  assert.equal(seen[0].size, null)
  assert.equal(seen[0].quality, 'high')
  assert.equal(seen[1].hasMask, true)
  assert.equal(seen[1].size, '3840x2160')
  assert.equal(seen[1].quality, 'high')
})
