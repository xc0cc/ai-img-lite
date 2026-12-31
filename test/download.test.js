import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { buildDownloadFilename, computeScaledDimensions, dedupeFilename, downloadBlob, formatAspectRatio } from '../src/utils/image.js'
import { computeExportDrawLayout, convertImageBlob, formatExportFilename, normalizeDownloadOptions } from '../src/utils/imageExport.js'
import { useDownload } from '../src/composables/useDownload.js'

const originalFetch = global.fetch
const originalDocument = global.document
const originalCreateObjectURL = URL.createObjectURL
const originalRevokeObjectURL = URL.revokeObjectURL

afterEach(() => {
  global.fetch = originalFetch
  global.document = originalDocument
  URL.createObjectURL = originalCreateObjectURL
  URL.revokeObjectURL = originalRevokeObjectURL
})

test('buildDownloadFilename strips image extensions and sanitizes invalid chars', () => {
  assert.equal(buildDownloadFilename('photo.jpg', 'image/png'), 'photo.png')
  assert.equal(buildDownloadFilename('photo.JPG (重试)', 'image/webp'), 'photo (重试).webp')
  assert.equal(buildDownloadFilename('a/b:c*d?e', 'image/jpeg'), 'a_b_c_d_e.jpg')
  assert.equal(buildDownloadFilename('', 'image/png'), 'result.png')
})

test('dedupeFilename appends numeric suffixes case-insensitively', () => {
  const used = new Set()
  assert.equal(dedupeFilename('生成图-01.png', used), '生成图-01.png')
  assert.equal(dedupeFilename('生成图-01.png', used), '生成图-01 (2).png')
  assert.equal(dedupeFilename('生成图-01.PNG', used), '生成图-01 (3).PNG')
})

test('formatAspectRatio formats common, non-standard, and invalid dimensions', () => {
  assert.equal(formatAspectRatio(1254, 1254), '1:1')
  assert.equal(formatAspectRatio(3840, 2160), '16:9')
  assert.equal(formatAspectRatio(2448, 3264), '3:4')
  assert.equal(formatAspectRatio(1312, 1199), '12:11')
  assert.equal(formatAspectRatio(1199, 1312), '11:12')
  assert.equal(formatAspectRatio(0, 100), '')
  assert.equal(formatAspectRatio(Number.NaN, 100), '')
})

test('downloadAllZip dedupes names, skips failed items, and tolerates remote fetch errors', async () => {
  let capturedBlob = null
  let capturedName = null

  global.document = {
    createElement() {
      return {
        href: '',
        download: '',
        click() {
          capturedName = this.download
        },
      }
    },
    body: {
      appendChild() {},
      removeChild() {},
    },
  }
  URL.createObjectURL = (blob) => {
    capturedBlob = blob
    return 'blob:test'
  }
  URL.revokeObjectURL = () => {}

  global.fetch = async (url) => {
    if (url.includes('broken')) {
      return new Response('forbidden', { status: 403 })
    }
    return new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { 'Content-Type': 'image/webp' },
    })
  }

  const { downloadAllZip } = useDownload()
  const summary = await downloadAllZip([
    { id: '1', name: '生成图-01.jpg', mimeType: 'image/png', base64: 'AA==', success: true },
    { id: '2', name: '生成图-01.png', mimeType: 'image/png', base64: 'AQ==', success: true },
    { id: '3', name: 'remote-ok', mimeType: 'image/png', url: 'https://cdn.example.com/ok', success: true },
    { id: '4', name: 'remote-fail', mimeType: 'image/png', url: 'https://cdn.example.com/broken', success: true },
    { id: '5', name: 'failed-item', mimeType: 'image/png', success: false, error: 'boom' },
  ])

  assert.equal(capturedName, 'processed-images.zip')
  assert.equal(summary.added, 3)
  assert.equal(summary.failed.length, 1)
  assert.equal(summary.failed[0].name, 'remote-fail')

  const zip = await JSZip.loadAsync(await capturedBlob.arrayBuffer())
  assert.deepEqual(Object.keys(zip.files).sort(), [
    'remote-ok.webp',
    '生成图-01 (2).png',
    '生成图-01.png',
  ])
})

test('computeScaledDimensions scales only when exceeding maxEdge', () => {
  assert.deepEqual(computeScaledDimensions(1000, 800, 0), { width: 1000, height: 800, scaled: false })
  assert.deepEqual(computeScaledDimensions(1000, 800, 2048), { width: 1000, height: 800, scaled: false })
  assert.deepEqual(computeScaledDimensions(4000, 2000, 2000), { width: 2000, height: 1000, scaled: true })
  assert.deepEqual(computeScaledDimensions(1500, 3000, 1500), { width: 750, height: 1500, scaled: true })
})

test('formatExportFilename expands date, mode, and index prefix templates safely', () => {
  const fixedNow = new Date(2026, 11, 27, 9, 5, 3)
  const name = formatExportFilename(
    'portrait.png',
    'image/webp',
    normalizeDownloadOptions({ format: 'image/webp', quality: 0.8, namePrefix: '{date}_{mode}_{index}_' }),
    { mode: 'edit', index: 3, now: fixedNow }
  )
  assert.equal(name, '20261227_图生图_03_portrait.webp')

  const plain = formatExportFilename('portrait.jpg', 'image/jpeg', normalizeDownloadOptions({}))
  assert.equal(plain, 'portrait.jpg')
})

test('computeExportDrawLayout supports original, maxEdge, fixed cover and contain', () => {
  const orig = computeExportDrawLayout(1600, 1200, { sizeMode: 'original' })
  assert.equal(orig.resized, false)
  assert.equal(orig.canvasWidth, 1600)
  assert.equal(orig.canvasHeight, 1200)

  const noUpscale = computeExportDrawLayout(800, 600, { sizeMode: 'maxEdge', maxEdge: 1536 })
  assert.equal(noUpscale.resized, false)

  const scaled = computeExportDrawLayout(3000, 1500, { sizeMode: 'maxEdge', maxEdge: 1500 })
  assert.equal(scaled.resized, true)
  assert.equal(scaled.canvasWidth, 1500)
  assert.equal(scaled.canvasHeight, 750)

  const cover = computeExportDrawLayout(2000, 1000, { sizeMode: 'fixed', fixedWidth: 1000, fixedHeight: 1000, fitMode: 'cover' })
  assert.equal(cover.canvasWidth, 1000)
  assert.equal(cover.canvasHeight, 1000)
  assert.equal(cover.sw, 1000)
  assert.equal(cover.sx, 500)

  const contain = computeExportDrawLayout(2000, 1000, { sizeMode: 'fixed', fixedWidth: 1000, fixedHeight: 1000, fitMode: 'contain' })
  assert.equal(contain.canvasWidth, 1000)
  assert.equal(contain.canvasHeight, 1000)
  assert.equal(contain.dw, 1000)
  assert.equal(contain.dh, 500)
  assert.equal(contain.dy, 250)
})

test('downloadAllZip creates separate 原图/ and 导出/ folders when includeOriginalInZip is enabled', async () => {
  let capturedBlob = null
  global.document = {
    createElement() {
      return { href: '', download: '', click() {} }
    },
    body: { appendChild() {}, removeChild() {} },
  }
  URL.createObjectURL = (blob) => {
    capturedBlob = blob
    return 'blob:test'
  }
  URL.revokeObjectURL = () => {}

  const { downloadAllZip } = useDownload()
  await downloadAllZip([
    { id: '1', name: 'dog.png', mimeType: 'image/png', base64: 'AA==', success: true },
  ], { includeOriginalInZip: true })

  const zip = await JSZip.loadAsync(await capturedBlob.arrayBuffer())
  assert.deepEqual(Object.keys(zip.files).sort(), [
    '原图/',
    '原图/dog.png',
    '导出/',
    '导出/dog.png',
  ])
})

test('preserves SVG filename extension and bypasses canvas conversion for SVG/GIF', async () => {
  assert.equal(buildDownloadFilename('icon.png', 'image/svg+xml'), 'icon.svg')
  assert.equal(buildDownloadFilename('icon.svg', 'image/png'), 'icon.png')

  const svgBlob = new Blob(['<svg></svg>'], { type: 'image/svg+xml' })
  const svgOut = await convertImageBlob(svgBlob, { format: 'image/jpeg', sizeMode: 'maxEdge', maxEdge: 1024 })
  assert.equal(svgOut.converted, false)
  assert.equal(svgOut.mimeType, 'image/svg+xml')
  assert.equal(svgOut.blob, svgBlob)

  const gifBlob = new Blob(['GIF89a'], { type: 'image/gif' })
  const gifOut = await convertImageBlob(gifBlob, { format: 'image/webp', sizeMode: 'fixed', fixedWidth: 512, fixedHeight: 512 })
  assert.equal(gifOut.converted, false)
  assert.equal(gifOut.mimeType, 'image/gif')
  assert.equal(gifOut.blob, gifBlob)
})

test('downloadBlob defers URL.revokeObjectURL instead of revoking synchronously', () => {
  let clicked = false
  let revoked = false
  global.document = {
    body: {
      appendChild() {},
      removeChild() {},
    },
    createElement() {
      return {
        href: '',
        download: '',
        click() { clicked = true },
      }
    },
  }
  URL.createObjectURL = () => 'blob:deferred-test'
  URL.revokeObjectURL = () => { revoked = true }

  downloadBlob(new Blob(['hello'], { type: 'text/plain' }), 'hello.txt')
  assert.equal(clicked, true)
  assert.equal(revoked, false)
})
