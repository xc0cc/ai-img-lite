import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createApiClient, detectImageMimeType, probeModelApiModes, resolveImageRequestOptions, sanitizeErrorBody, testApiConnection } from '../src/utils/api.js'

const originalFetch = global.fetch

afterEach(() => {
  global.fetch = originalFetch
})

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

test('Images API builds an edit request and parses b64_json', async () => {
  let request
  global.fetch = async (url, options) => {
    request = { url, options }
    return jsonResponse({ data: [{ b64_json: 'RESULT_BASE64' }] })
  }

  const client = createApiClient('https://api.example/', 'test-key', 'test-model', 'images', true, 0)
  const result = await client.processImage('AA==', 'image/png', 'system prompt', 'user prompt')

  assert.equal(request.url, 'https://api.example/v1/images/edits')
  assert.equal(request.options.headers.Authorization, 'Bearer test-key')
  assert.equal(request.options.body.get('model'), 'test-model')
  assert.equal(request.options.body.get('prompt'), 'system prompt\nuser prompt')
  assert.equal(request.options.body.get('n'), '1')
  assert.equal(result.mimeType, 'image/png')
  assert.equal(result.base64, 'RESULT_BASE64')
})

test('Images API builds a text-to-image generation request', async () => {
  let request
  global.fetch = async (url, options) => {
    request = { url, options }
    return jsonResponse({ data: [{ b64_json: 'GENERATED_BASE64' }] })
  }

  const client = createApiClient('https://api.example/', 'test-key', 'test-model', 'images', true, 0)
  const result = await client.generateImage('system prompt', 'a red paper boat', undefined, { size: '1536x1024' })

  assert.equal(request.url, 'https://api.example/v1/images/generations')
  assert.equal(request.options.headers.Authorization, 'Bearer test-key')
  assert.equal(request.options.headers['Content-Type'], 'application/json')
  assert.deepEqual(JSON.parse(request.options.body), {
    model: 'test-model',
    prompt: 'system prompt\na red paper boat',
    n: 1,
    size: '1536x1024',
  })
  assert.equal(result.base64, 'GENERATED_BASE64')
})

test('Chat API parses image_url data URLs', async () => {
  global.fetch = async () => jsonResponse({
    choices: [{
      message: {
        content: [{
          type: 'image_url',
          image_url: { url: 'data:image/webp;base64,WEBP_BASE64' },
        }],
      },
    }],
  })

  const client = createApiClient('https://api.example', 'test-key', 'chat-model', 'chat', true, 0)
  const result = await client.processImage('AA==', 'image/png', '', 'edit this')

  assert.equal(result.mimeType, 'image/webp')
  assert.equal(result.base64, 'WEBP_BASE64')
})

test('Chat API text-to-image request omits image input', async () => {
  let body
  global.fetch = async (_url, options) => {
    body = JSON.parse(options.body)
    return jsonResponse({
      choices: [{
        message: {
          content: [{
            type: 'image_url',
            image_url: { url: 'data:image/png;base64,CHAT_GENERATED' },
          }],
        },
      }],
    })
  }

  const client = createApiClient('https://api.example', 'test-key', 'chat-model', 'chat', true, 0)
  const result = await client.generateImage('be precise', 'a glass forest', undefined, { size: '1024x1536' })

  assert.equal(body.messages[0].role, 'system')
  assert.deepEqual(body.messages[1].content, [{ type: 'text', text: 'a glass forest\n\nOutput image size: 1024x1536.' }])
  assert.equal(result.base64, 'CHAT_GENERATED')
})

test('429 responses retry with retry callback', async () => {
  let calls = 0
  const retries = []
  global.fetch = async () => {
    calls++
    if (calls === 1) return new Response('rate limited', { status: 429 })
    return jsonResponse({ data: [{ b64_json: 'AFTER_RETRY' }] })
  }

  const client = createApiClient(
    'https://api.example',
    'test-key',
    'test-model',
    'images',
    true,
    1,
    (status, count) => retries.push({ status, count }),
    1
  )
  const result = await client.processImage('AA==', 'image/png', '', 'edit this')

  assert.equal(calls, 2)
  assert.deepEqual(retries, [{ status: 429, count: 1 }])
  assert.equal(result.base64, 'AFTER_RETRY')
})

test('normalizes Base URL ending with /v1 to avoid duplicate /v1/v1 paths', async () => {
  let requestUrl
  global.fetch = async (url) => {
    requestUrl = url
    return jsonResponse({ data: [{ b64_json: 'OK' }] })
  }

  const client = createApiClient('https://api.example/v1/', 'test-key', 'test-model', 'images', true, 0)
  await client.processImage('AA==', 'image/png', '', 'edit this')

  assert.equal(requestUrl, 'https://api.example/v1/images/edits')
})

test('Chat API parses Markdown https image URLs and message.images', async () => {
  global.fetch = async () => jsonResponse({
    choices: [{
      message: {
        content: 'Here is your image: ![result](https://cdn.example.com/out.png)',
      },
    }],
  })
  const client = createApiClient('https://api.example', 'test-key', 'chat-model', 'chat', true, 0)
  const markdownResult = await client.processImage('AA==', 'image/png', '', 'edit this')
  assert.equal(markdownResult.url, 'https://cdn.example.com/out.png')
  assert.equal(markdownResult.base64, null)

  global.fetch = async () => jsonResponse({
    choices: [{
      message: {
        content: '',
        images: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,IMG_LIST_B64' } }],
      },
    }],
  })
  const imagesFieldResult = await client.processImage('AA==', 'image/png', '', 'edit this')
  assert.equal(imagesFieldResult.mimeType, 'image/jpeg')
  assert.equal(imagesFieldResult.base64, 'IMG_LIST_B64')
})

test('retries 502 and 503 gateway errors when retry is enabled', async () => {
  let calls = 0
  const retries = []
  global.fetch = async () => {
    calls++
    if (calls === 1) return new Response('bad gateway', { status: 502 })
    if (calls === 2) return new Response('unavailable', { status: 503 })
    return jsonResponse({ data: [{ b64_json: 'RECOVERED' }] })
  }

  const client = createApiClient(
    'https://api.example',
    'test-key',
    'test-model',
    'images',
    true,
    3,
    (status, count) => retries.push({ status, count }),
    1
  )
  const result = await client.processImage('AA==', 'image/png', '', 'edit this')

  assert.equal(calls, 3)
  assert.deepEqual(retries, [{ status: 502, count: 1 }, { status: 503, count: 2 }])
  assert.equal(result.base64, 'RECOVERED')
})

test('detectImageMimeType identifies base64 magic bytes and URL extensions', () => {
  assert.equal(detectImageMimeType('/9j/4AAQSkZJRg==', null), 'image/jpeg')
  assert.equal(detectImageMimeType('UklGRhIAAABXRUJQ', null), 'image/webp')
  assert.equal(detectImageMimeType('iVBORw0KGgoAAAANS', null), 'image/png')
  assert.equal(detectImageMimeType(null, 'https://cdn.example.com/a/b.jpg?token=1#frag'), 'image/jpeg')
  assert.equal(detectImageMimeType(null, 'https://cdn.example.com/a/b.webp'), 'image/webp')
  assert.equal(detectImageMimeType('RESULT_BASE64', null), 'image/png')
})

test('does not retry network errors when retry429 is false', async () => {
  let calls = 0
  global.fetch = async () => {
    calls++
    throw new TypeError('Failed to fetch')
  }

  const client = createApiClient('https://api.example', 'test-key', 'test-model', 'images', false, 3, undefined, 1)
  await assert.rejects(
    () => client.processImage('AA==', 'image/png', '', 'edit this'),
    /API error 0: 网络请求失败$/
  )
  assert.equal(calls, 1)
})

test('times out slow requests and recovers when retry is enabled', async () => {
  let calls = 0
  const retries = []
  global.fetch = async (_url, options) => {
    calls++
    if (calls === 1) {
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'))
        }, { once: true })
      })
    }
    return jsonResponse({ data: [{ b64_json: 'AFTER_TIMEOUT' }] })
  }

  const client = createApiClient(
    'https://api.example',
    'test-key',
    'test-model',
    'images',
    true,
    1,
    (status, count) => retries.push({ status, count }),
    1,
    25
  )
  const result = await client.processImage('AA==', 'image/png', '', 'edit this')
  assert.equal(calls, 2)
  assert.deepEqual(retries, [{ status: 408, count: 1 }])
  assert.equal(result.base64, 'AFTER_TIMEOUT')

  const noRetryClient = createApiClient('https://api.example', 'test-key', 'test-model', 'images', false, 1, undefined, 1, 20)
  global.fetch = async (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => {
      reject(new DOMException('Aborted', 'AbortError'))
    }, { once: true })
  })
  await assert.rejects(
    () => noRetryClient.processImage('AA==', 'image/png', '', 'edit this'),
    /API error 408: 请求超时$/
  )
})

test('respects Retry-After header on 429 responses', async () => {
  let calls = 0
  global.fetch = async () => {
    calls++
    if (calls === 1) {
      return new Response('rate limited', {
        status: 429,
        headers: { 'Retry-After': '0.02' },
      })
    }
    return jsonResponse({ data: [{ b64_json: 'RETRY_AFTER_OK' }] })
  }

  const client = createApiClient('https://api.example', 'test-key', 'test-model', 'images', true, 1, undefined, 5000)
  const start = Date.now()
  const result = await client.processImage('AA==', 'image/png', '', 'edit this')
  const elapsed = Date.now() - start

  assert.equal(calls, 2)
  assert.equal(result.base64, 'RETRY_AFTER_OK')
  assert.ok(elapsed < 1000, `expected Retry-After to override long backoff, took ${elapsed}ms`)
})

test('testApiConnection diagnoses 200, auth errors, CORS/network errors, and timeouts', async () => {
  global.fetch = async () => jsonResponse({ data: [{ id: 'm1' }, { id: 'm2' }] })
  const ok = await testApiConnection('https://api.example/v1', 'sk-ok')
  assert.equal(ok.ok, true)
  assert.equal(ok.modelCount, 2)
  assert.match(ok.message, /检测到 2 个模型/)

  global.fetch = async () => new Response('unauthorized', { status: 401 })
  const unauth = await testApiConnection('https://api.example', 'sk-bad')
  assert.equal(unauth.ok, false)
  assert.equal(unauth.status, 401)
  assert.match(unauth.message, /认证失败/)

  global.fetch = async () => { throw new TypeError('Failed to fetch') }
  const cors = await testApiConnection('https://api.example', 'sk-key')
  assert.equal(cors.ok, false)
  assert.equal(cors.status, 0)
  assert.match(cors.message, /CORS/)

  global.fetch = async (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
  })
  const timeout = await testApiConnection('https://api.example', 'sk-key', undefined, 20)
  assert.equal(timeout.ok, false)
  assert.equal(timeout.status, 408)
  assert.match(timeout.message, /连接超时/)
})

test('resolveImageRequestOptions handles none, openai, and google presets', () => {
  assert.deepEqual(resolveImageRequestOptions({ imageParamPreset: 'none' }), {})
  assert.deepEqual(resolveImageRequestOptions({ imageParamPreset: 'none' }, '1536x1024'), { size: '1536x1024' })

  assert.deepEqual(
    resolveImageRequestOptions({ imageParamPreset: 'openai', openaiSize: '1024x1536', openaiQuality: 'high' }),
    { size: '1024x1536', quality: 'high' }
  )
  assert.deepEqual(
    resolveImageRequestOptions({ imageParamPreset: 'openai', openaiSize: '1536x864', openaiResolution: '2K', openaiQuality: 'high' }),
    { size: '2560x1440', quality: 'high' }
  )
  assert.deepEqual(
    resolveImageRequestOptions({ imageParamPreset: 'openai', openaiSize: '1536x864', openaiResolution: '4K', openaiQuality: 'high' }),
    { size: '3840x2160', quality: 'high' }
  )
  assert.deepEqual(
    resolveImageRequestOptions({ imageParamPreset: 'openai', openaiSize: 'auto', openaiResolution: '4K', openaiQuality: 'high' }),
    { quality: 'high' }
  )
  assert.deepEqual(
    resolveImageRequestOptions({ imageParamPreset: 'openai', openaiSize: 'auto', openaiQuality: 'low' }, '1024x1024'),
    { size: '1024x1024', quality: 'low' }
  )
  assert.deepEqual(
    resolveImageRequestOptions({
      imageParamPreset: 'openai',
      openaiBackground: 'transparent',
      openaiOutputFormat: 'webp',
      openaiOutputCompression: 80,
      openaiModeration: 'low',
    }),
    { background: 'transparent', outputFormat: 'webp', outputCompression: 80, moderation: 'low' }
  )
  assert.deepEqual(
    resolveImageRequestOptions({
      imageParamPreset: 'openai',
      openaiOutputFormat: 'svg',
      openaiOutputCompression: 70,
    }),
    { outputFormat: 'svg' }
  )

  assert.deepEqual(
    resolveImageRequestOptions({ imageParamPreset: 'google', googleAspectRatio: '16:9', googleImageSize: '2K' }),
    { aspectRatio: '16:9', imageSize: '2K' }
  )
})

test('Images API sends optional size and quality on edit and generate', async () => {
  let editRequest
  global.fetch = async (url, options) => {
    editRequest = { url, options }
    return jsonResponse({ data: [{ b64_json: 'EDIT_OK' }] })
  }
  const client = createApiClient('https://api.example', 'sk-test', 'gpt-image-2', 'images', true, 0)
  await client.processImage('AA==', 'image/png', '', 'sharpen', undefined, {
    size: '1024x1024',
    quality: 'medium',
    background: 'transparent',
    outputFormat: 'webp',
    outputCompression: 80,
    moderation: 'low',
  })
  assert.equal(editRequest.options.body.get('size'), '1024x1024')
  assert.equal(editRequest.options.body.get('quality'), 'medium')
  assert.equal(editRequest.options.body.get('background'), 'transparent')
  assert.equal(editRequest.options.body.get('output_format'), 'webp')
  assert.equal(editRequest.options.body.get('output_compression'), '80')
  assert.equal(editRequest.options.body.get('moderation'), 'low')

  let genBody
  global.fetch = async (_url, options) => {
    genBody = JSON.parse(options.body)
    return jsonResponse({ data: [{ b64_json: 'PHN2Zz48L3N2Zz4=' }] })
  }
  const genRes = await client.generateImage('', 'draw a lamp', undefined, {
    size: '1536x1024',
    quality: 'high',
    background: 'transparent',
    outputFormat: 'svg',
    moderation: 'low',
  })
  assert.equal(genBody.size, '1536x1024')
  assert.equal(genBody.quality, 'high')
  assert.equal(genBody.background, 'transparent')
  assert.equal(genBody.output_format, 'svg')
  assert.equal(genBody.moderation, 'low')
  assert.equal(genRes.mimeType, 'image/svg+xml')
})

test('Chat API appends Google aspectRatio and imageSize hints to prompt', async () => {
  let body
  global.fetch = async (_url, options) => {
    body = JSON.parse(options.body)
    return jsonResponse({
      choices: [{ message: { content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,OK' } }] } }],
    })
  }
  const client = createApiClient('https://api.example', 'sk-test', 'gemini-image', 'chat', true, 0)
  await client.generateImage('', 'neon alley', undefined, { aspectRatio: '16:9', imageSize: '4K' })
  assert.deepEqual(body.messages[0].content, [
    { type: 'text', text: 'neon alley\n\nOutput requirements: aspect ratio 16:9, resolution 4K.' },
  ])
})

test('sanitizeErrorBody masks sk-, AIza, Bearer tokens, and explicit custom apiKey', () => {
  const raw = 'auth failed for AIzaSyDummyGoogleApiKey1234567890, Bearer custom.jwt.token123, and my-vendor-secret-999'
  const masked = sanitizeErrorBody(raw, 'my-vendor-secret-999')
  assert.equal(masked.includes('AIzaSyDummy'), false)
  assert.equal(masked.includes('custom.jwt.token123'), false)
  assert.equal(masked.includes('my-vendor-secret-999'), false)
  assert.match(masked, /AIza\*\*\*/)
  assert.match(masked, /Bearer \*\*\*/)
})

test('cancelling inside onRetry aborts sleep immediately instead of waiting', async () => {
  const controller = new AbortController()
  global.fetch = async () => new Response('rate limited', { status: 429 })

  const client = createApiClient(
    'https://api.example',
    'sk-test',
    'gpt-image-2',
    'images',
    true,
    3,
    () => controller.abort(),
    5000
  )
  const start = Date.now()
  await assert.rejects(
    () => client.processImage('AA==', 'image/png', '', 'edit', controller.signal),
    /已取消/
  )
  assert.ok(Date.now() - start < 500, 'should abort immediately without waiting for retry backoff')
})

test('Chat API parses image url variants, text-only content arrays, and non-JSON 200 responses', async () => {
  const client = createApiClient('https://api.example', 'custom-key-secret', 'chat-model', 'chat', false, 0)

  global.fetch = async () => jsonResponse({
    choices: [{
      message: {
        content: [{ type: 'image', url: 'https://cdn.example.com/pic.webp' }],
      },
    }],
  })
  const directUrl = await client.generateImage('', 'draw')
  assert.equal(directUrl.url, 'https://cdn.example.com/pic.webp')
  assert.equal(directUrl.mimeType, 'image/webp')

  global.fetch = async () => jsonResponse({
    choices: [{
      message: {
        content: [{ type: 'text', text: 'Safety policy blocked this request.' }],
      },
    }],
  })
  const textOnly = await client.generateImage('', 'draw')
  assert.equal(textOnly.text, 'Safety policy blocked this request.')

  global.fetch = async () => new Response('<html>blocked custom-key-secret</html>', { status: 200 })
  await assert.rejects(
    () => client.generateImage('', 'draw'),
    (err) => {
      assert.match(err.message, /非 JSON 响应/)
      assert.equal(err.message.includes('custom-key-secret'), false)
      return true
    }
  )
})

test('processImages sends multiple reference images via image[] for Images API and image_url list for Chat API', async () => {
  let imagesForm = null
  global.fetch = async (_url, options) => {
    imagesForm = options.body
    return jsonResponse({ data: [{ b64_json: 'MULTI_IMG_OK' }] })
  }
  const imagesClient = createApiClient('https://api.example', 'sk-test', 'gpt-image-2', 'images', false, 0)
  const refs = [
    { base64: 'AA==', mimeType: 'image/png', name: 'person.png' },
    { base64: 'AQ==', mimeType: 'image/jpeg', name: 'outfit.jpg' },
  ]
  const res1 = await imagesClient.processImages(refs, '', 'combine outfit onto person')
  assert.equal(res1.base64, 'MULTI_IMG_OK')
  assert.equal(imagesForm.getAll('image[]').length, 2)
  assert.equal(imagesForm.getAll('image').length, 0)

  let chatBody = null
  global.fetch = async (_url, options) => {
    chatBody = JSON.parse(options.body)
    return jsonResponse({
      choices: [{ message: { content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,CHAT_MULTI_OK' } }] } }],
    })
  }
  const chatClient = createApiClient('https://api.example', 'sk-test', 'gemini-img', 'chat', false, 0)
  const res2 = await chatClient.processImages(refs, '', 'blend styles')
  assert.equal(res2.base64, 'CHAT_MULTI_OK')
  const content = chatBody.messages[0].content
  assert.equal(content.length, 3)
  assert.equal(content[0].type, 'text')
  assert.equal(content[1].image_url.url, 'data:image/png;base64,AA==')
  assert.equal(content[2].image_url.url, 'data:image/jpeg;base64,AQ==')
})

test('retries No image in response when noImage rule is enabled and skips when disabled', async () => {
  let calls = 0
  global.fetch = async () => {
    calls++
    if (calls === 1) return jsonResponse({ data: [] })
    return jsonResponse({ data: [{ b64_json: 'RECOVERED_IMG' }] })
  }

  const retryEvents = []
  const enabledClient = createApiClient(
    'https://api.example',
    'sk-test',
    'gpt-image-2',
    'images',
    true,
    2,
    (status, count) => retryEvents.push({ status, count }),
    1,
    5000,
    { noImage: true }
  )
  const ok = await enabledClient.generateImage('', 'a dog')
  assert.equal(ok.base64, 'RECOVERED_IMG')
  assert.equal(calls, 2)
  assert.equal(retryEvents.length, 1)

  calls = 0
  const disabledClient = createApiClient(
    'https://api.example',
    'sk-test',
    'gpt-image-2',
    'images',
    true,
    2,
    undefined,
    1,
    5000,
    { noImage: false }
  )
  await assert.rejects(() => disabledClient.generateImage('', 'a dog'), /No image in response/)
  assert.equal(calls, 1)
})

test('respects badRequest400 and server500 retry rules and never retries 401/403', async () => {
  let calls = 0
  global.fetch = async () => {
    calls++
    if (calls === 1) return new Response('bad request', { status: 400 })
    return jsonResponse({ data: [{ b64_json: 'AFTER_400' }] })
  }
  const off400 = createApiClient('https://api.example', 'sk-test', 'm', 'images', true, 2, undefined, 1, 5000, { badRequest400: false })
  await assert.rejects(() => off400.generateImage('', 'x'), /API error 400/)
  assert.equal(calls, 1)

  calls = 0
  const on400 = createApiClient('https://api.example', 'sk-test', 'm', 'images', true, 2, undefined, 1, 5000, { badRequest400: true })
  const res400 = await on400.generateImage('', 'x')
  assert.equal(res400.base64, 'AFTER_400')
  assert.equal(calls, 2)

  calls = 0
  global.fetch = async () => {
    calls++
    if (calls === 1) return new Response('internal', { status: 500 })
    return jsonResponse({ data: [{ b64_json: 'AFTER_500' }] })
  }
  const off500 = createApiClient('https://api.example', 'sk-test', 'm', 'images', true, 2, undefined, 1, 5000, { server500: false })
  await assert.rejects(() => off500.generateImage('', 'x'), /API error 500/)
  assert.equal(calls, 1)

  calls = 0
  const on500 = createApiClient('https://api.example', 'sk-test', 'm', 'images', true, 2, undefined, 1, 5000, { server500: true })
  const res500 = await on500.generateImage('', 'x')
  assert.equal(res500.base64, 'AFTER_500')
  assert.equal(calls, 2)

  calls = 0
  global.fetch = async () => {
    calls++
    return new Response('unauthorized', { status: 401 })
  }
  const allOn = createApiClient('https://api.example', 'sk-test', 'm', 'images', true, 3, undefined, 1, 5000, {
    rateLimit: true,
    gateway: true,
    server500: true,
    networkTimeout: true,
    noImage: true,
    badRequest400: true,
    other: true,
  })
  await assert.rejects(() => allOn.generateImage('', 'x'), /API error 401/)
  assert.equal(calls, 1)
})

test('Images API sends mask field and Chat API sends highlighted overlay guide', async () => {
  let capturedForm = null
  global.fetch = async (_url, options) => {
    capturedForm = options.body
    return jsonResponse({ data: [{ b64_json: 'MASKED_OK' }] })
  }
  const imagesClient = createApiClient('https://api.example', 'sk-test', 'gpt-image-2', 'images')
  await imagesClient.processImage('AA==', 'image/png', '', 'change cup', undefined, { maskBase64: 'AQ==' })
  assert.ok(capturedForm.get('mask'))
  assert.equal(capturedForm.get('mask').name, 'mask.png')

  let capturedBody = null
  global.fetch = async (_url, options) => {
    capturedBody = JSON.parse(options.body)
    return jsonResponse({
      choices: [{ message: { content: '![out](data:image/png;base64,CHAT_MASKED_OK)' } }],
    })
  }
  const chatClient = createApiClient('https://api.example', 'sk-test', 'gemini-image', 'chat')
  await chatClient.processImage('AA==', 'image/png', '', 'change cup', undefined, { maskOverlayBase64: 'AQ==' })
  const userContent = capturedBody.messages[0].content
  const imageParts = userContent.filter(p => p.type === 'image_url')
  const textPart = userContent.find(p => p.type === 'text')
  assert.equal(imageParts.length, 2)
  assert.match(imageParts[1].image_url.url, /^data:image\/png;base64,AQ==$/)
  assert.match(textPart.text, /\[Inpainting Mask Guide\]/)
})

test('probeModelApiModes detects single supported mode, text-only chat, faster winner, and abort', async () => {
  // Images succeeds, Chat returns text only
  global.fetch = async (url) => {
    if (String(url).includes('/images/generations')) {
      return jsonResponse({ data: [{ b64_json: 'IMG_OK' }] })
    }
    return jsonResponse({ choices: [{ message: { content: 'Sorry, text only' } }] })
  }
  const r1 = await probeModelApiModes('https://api.example', 'sk-test', 'm1')
  assert.equal(r1.images.ok, true)
  assert.equal(r1.chat.ok, false)
  assert.match(r1.chat.message, /仅返回文本/)
  assert.equal(r1.recommendedMode, 'images')

  // Chat succeeds, Images returns 404
  global.fetch = async (url) => {
    if (String(url).includes('/images/generations')) {
      return new Response('not found', { status: 404 })
    }
    return jsonResponse({ choices: [{ message: { content: '![out](data:image/png;base64,OK)' } }] })
  }
  const r2 = await probeModelApiModes('https://api.example', 'sk-test', 'm2')
  assert.equal(r2.images.ok, false)
  assert.match(r2.images.message, /404/)
  assert.equal(r2.chat.ok, true)
  assert.equal(r2.recommendedMode, 'chat')

  // Both succeed, Chat faster
  global.fetch = async (url) => {
    if (String(url).includes('/images/generations')) {
      await new Promise(r => setTimeout(r, 40))
      return jsonResponse({ data: [{ b64_json: 'IMG_SLOW' }] })
    }
    return jsonResponse({ choices: [{ message: { content: '![out](data:image/png;base64,CHAT_FAST)' } }] })
  }
  const r3 = await probeModelApiModes('https://api.example', 'sk-test', 'm3')
  assert.equal(r3.images.ok, true)
  assert.equal(r3.chat.ok, true)
  assert.equal(r3.recommendedMode, 'chat')

  // AbortSignal cancels immediately
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    () => probeModelApiModes('https://api.example', 'sk-test', 'm4', controller.signal),
    /已取消/
  )
})
