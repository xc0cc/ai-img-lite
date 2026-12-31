import { test } from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import {
  DEFAULT_WORKSPACE_ID,
  DEFAULT_WORKSPACE_NAME,
  collectAllEntriesReferencedBlobKeys,
  collectReferencedBlobKeys,
  computeCacheStatsFromEntries,
  deserializeImages,
  deserializeResults,
  estimateSnapshotBytes,
  mergeInterruptedRun,
  normalizeWorkspacesState,
  recoverInterruptedLogs,
  serializeImages,
  serializeImagesAsBlobRefs,
  serializeResults,
  serializeResultsAsBlobRefs,
  workspaceEntryKey,
} from '../src/utils/localCache.js'
import { buildRecordsCsv, escapeCsvCell, exportArchiveZip } from '../src/utils/archiveExport.js'

const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

test('serializes and deserializes images and results without blob URLs', () => {
  const images = [{
    id: 'img-1',
    name: 'cat.png',
    size: 123,
    width: 100,
    height: 100,
    compressed: false,
    mimeType: 'image/png',
    base64: TINY_PNG_B64,
    previewUrl: 'blob:http://localhost/old-1',
    dataUrl: 'data:image/png;base64,old',
  }]
  const serializedImgs = serializeImages(images)
  assert.equal('previewUrl' in serializedImgs[0], false)
  assert.equal('dataUrl' in serializedImgs[0], false)

  const restoredImgs = deserializeImages(serializedImgs)
  assert.equal(restoredImgs[0].name, 'cat.png')
  assert.ok(restoredImgs[0].previewUrl.startsWith('data:image/png;base64,'))

  const results = [{
    id: 'res-1',
    imageId: 'img-1',
    name: 'cat.png',
    success: false,
    retrying: true,
    error: '请求中...',
    task: {
      id: 'img-1',
      name: 'cat.png',
      mode: 'edit',
      userPrompt: 'enhance',
      previewUrl: 'blob:http://localhost/old-2',
    },
  }]
  const serializedRes = serializeResults(results)
  assert.equal('previewUrl' in serializedRes[0].task, false)

  const restoredRes = deserializeResults(serializedRes)
  assert.equal(restoredRes[0].retrying, false)
  assert.equal(restoredRes[0].success, false)
  assert.match(restoredRes[0].error, /页面刷新中断/)
})

test('recovers interrupted logs and merges unfinished active run tasks', () => {
  const recoveredLogs = recoverInterruptedLogs([
    { id: 'a', name: 'a.png', status: 'processing', startTime: 1000, endTime: null, durationMs: null },
    { id: 'b', name: 'b.png', status: 'success', startTime: 1000, endTime: 2500, durationMs: 1500 },
  ])
  assert.equal(recoveredLogs[0].status, 'failed')
  assert.equal(recoveredLogs[0].error, '页面刷新中断')
  assert.equal(typeof recoveredLogs[0].endTime, 'number')
  assert.equal(recoveredLogs[1].status, 'success')
  assert.equal(recoveredLogs[1].durationMs, 1500)

  const resultsByMode = {
    edit: [{ id: 'done', name: 'done.png', success: true }],
    generate: [],
  }
  const merged = mergeInterruptedRun({
    mode: 'edit',
    tasks: [
      { id: 'done', name: 'done.png', mode: 'edit' },
      { id: 'pending', name: 'pending.png', mode: 'edit', userPrompt: 'test' },
    ],
  }, resultsByMode)

  assert.equal(merged.addedCount, 1)
  assert.equal(resultsByMode.edit.length, 2)
  assert.equal(resultsByMode.edit[1].id, 'pending')
  assert.equal(resultsByMode.edit[1].success, false)
  assert.match(resultsByMode.edit[1].error, /页面刷新中断/)
})

test('estimates snapshot bytes cleanly', () => {
  assert.equal(estimateSnapshotBytes({
    inputs: [],
    resultsEdit: [],
    resultsGenerate: [],
    logs: [],
    promptHistory: [],
  }), 0)

  const bytes = estimateSnapshotBytes({
    inputs: [{ size: 1000, base64: '' }],
    resultsEdit: [{ sizeBytes: 2500, task: { userPrompt: 'hello' } }],
    resultsGenerate: [],
    logs: [{ id: '1' }],
    promptHistory: [{ text: 'world' }],
  })
  assert.ok(bytes > 3500)
})

test('builds UTF-8 BOM CSV and exports archive ZIP with folders', async () => {
  assert.equal(escapeCsvCell('a, "b"\nc'), '"a, ""b""\nc"')

  const csv = buildRecordsCsv({
    logs: [{
      id: 'r1',
      name: 'dog.png',
      type: '首次',
      status: 'success',
      statusCode: 200,
      retryCount: 0,
      startTime: 1700000000000,
      endTime: 1700000005000,
      durationMs: 5000,
    }],
    generateResults: [{
      id: 'r1',
      name: 'dog.png',
      success: true,
      mimeType: 'image/png',
      base64: TINY_PNG_B64,
      sizeBytes: 68,
      task: { mode: 'generate', userPrompt: 'cute, "happy" dog' },
    }],
    fileMap: { r1: 'results-generate/dog.png' },
  })
  assert.ok(csv.startsWith('\uFEFF'))
  assert.match(csv, /"cute, ""happy"" dog"/)
  assert.match(csv, /results-generate\/dog\.png/)

  const archive = await exportArchiveZip({
    images: [{ id: 'i1', name: 'src.png', mimeType: 'image/png', base64: TINY_PNG_B64 }],
    editResults: [{ id: 'e1', name: 'edit.png', success: true, mimeType: 'image/png', base64: TINY_PNG_B64, sizeBytes: 68, task: { mode: 'edit', userPrompt: 'brighten' } }],
    generateResults: [{ id: 'g1', name: 'gen.png', success: true, mimeType: 'image/png', base64: TINY_PNG_B64, sizeBytes: 68, task: { mode: 'generate', userPrompt: 'lake' } }],
    logs: [{ id: 'g1', name: 'gen.png', status: 'success', statusCode: 200, retryCount: 0, startTime: 1000, endTime: 2000, durationMs: 1000 }],
    promptHistory: [{ mode: 'generate', model: 'gpt-image-2', usedAt: 1000, text: 'lake' }],
  })
  assert.equal(archive.fileCount, 3)
  assert.match(archive.filename, /\.zip$/)

  const loaded = await JSZip.loadAsync(await archive.blob.arrayBuffer())
  assert.ok(loaded.file('处理记录.csv'))
  assert.ok(loaded.file('提示词历史.csv'))
  assert.ok(loaded.file('inputs/src.png'))
  assert.ok(loaded.file('results-edit/edit.png'))
  assert.ok(loaded.file('results-generate/gen.png'))
})

test('exportArchiveZip preserves jpg and webp extensions and protects CSV against formula injection', async () => {
  assert.equal(escapeCsvCell('=CMD|calc'), "'=CMD|calc")
  assert.equal(escapeCsvCell('+SUM(A1:A2)'), "'+SUM(A1:A2)")
  assert.equal(escapeCsvCell('-no blur'), "'-no blur")
  assert.equal(escapeCsvCell('@evil'), "'@evil")
  assert.equal(escapeCsvCell('-12.5'), '-12.5')

  const archive = await exportArchiveZip({
    images: [{ id: 'i-jpg', name: 'photo.jpg', mimeType: 'image/jpeg', base64: '/9j/AA==' }],
    editResults: [{ id: 'e-webp', name: 'photo.jpg', success: true, mimeType: 'image/webp', base64: 'UklGRg==', sizeBytes: 120, task: { mode: 'edit', userPrompt: '=1+1' } }],
    generateResults: [{ id: 'g-jpg', name: '生成图-01', success: true, mimeType: 'image/jpeg', base64: '/9j/AA==', sizeBytes: 240, task: { mode: 'generate', userPrompt: 'sunset' } }],
    logs: [
      { id: 'g-jpg', resultId: 'g-jpg', imageId: 'g-jpg', mode: 'generate', name: '生成图-01', type: '首次', status: 'failed', statusCode: 500, retryCount: 0, startTime: 1000, endTime: 1500, durationMs: 500, error: '=HYPERLINK("http://x")' },
      { id: 'g-jpg_retry_1700000002000_0', resultId: 'g-jpg', imageId: 'g-jpg', mode: 'generate', name: '生成图-01', type: '重试', status: 'success', statusCode: 200, retryCount: 0, startTime: 2000, endTime: 3000, durationMs: 1000 },
    ],
  })

  const loaded = await JSZip.loadAsync(await archive.blob.arrayBuffer())
  assert.ok(loaded.file('inputs/photo.jpg'))
  assert.ok(loaded.file('results-edit/photo.webp'))
  assert.ok(loaded.file('results-generate/生成图-01.jpg'))

  const csv = await loaded.file('处理记录.csv').async('string')
  const lines = csv.replace(/^\uFEFF/, '').split('\r\n')
  assert.equal(lines.length, 3)
  // 失败的首次日志不应误挂归档路径，且错误公式已转义
  assert.match(lines[1], /^1,文生图,首次,生成图-01,失败,500,0,.*,sunset,,"\'=HYPERLINK\(""http:\/\/x""\)"$/)
  // 原地重试成功日志正确匹配到文生图、文件大小、提示词与归档文件
  assert.match(lines[2], /^2,文生图,重试,生成图-01,成功,200,0,.*,240 B,sunset,results-generate\/生成图-01\.jpg,$/)
})

test('mergeInterruptedRun rehydrates lightweight edit tasks from restored inputs', () => {
  const resultsByMode = { edit: [], generate: [] }
  const merged = mergeInterruptedRun(
    {
      mode: 'edit',
      tasks: [{ id: 'img-1', imageId: 'img-1', name: 'cat.jpg', mode: 'edit', userPrompt: 'enhance' }],
    },
    resultsByMode,
    [{ id: 'img-1', name: 'cat.jpg', mimeType: 'image/jpeg', base64: '/9j/AA==', previewUrl: 'blob:restored-1' }]
  )
  assert.equal(merged.addedCount, 1)
  assert.equal(resultsByMode.edit[0].task.base64, '/9j/AA==')
  assert.equal(resultsByMode.edit[0].sourcePreviewUrl, 'blob:restored-1')
})

test('blob-ref cache serialization omits base64, deduplicates shared input blobs, and tracks referenced keys', () => {
  const inputImg = {
    id: 'img-1',
    name: 'cat.jpg',
    size: 500,
    mimeType: 'image/jpeg',
    customPrompt: 'warm sunset',
    base64: '/9j/AA==',
  }
  const { records: imgRecords, blobEntries: imgBlobs } = serializeImagesAsBlobRefs([inputImg])
  assert.equal(imgRecords[0].blobKey, 'input:img-1')
  assert.equal(imgRecords[0].customPrompt, 'warm sunset')
  assert.equal('base64' in imgRecords[0], false)
  assert.equal(imgBlobs.length, 1)

  const editRes = {
    id: 'res-1',
    imageId: 'img-1',
    name: 'cat.jpg',
    success: true,
    mimeType: 'image/webp',
    base64: 'UklGRg==',
    sizeBytes: 320,
    task: {
      id: 'img-1',
      mode: 'edit',
      mimeType: 'image/jpeg',
      base64: '/9j/AA==',
      userPrompt: 'warm sunset',
    },
  }
  const { records: resRecords, blobEntries: resBlobs } = serializeResultsAsBlobRefs([editRes], new Set(['img-1']))
  assert.equal(resRecords[0].blobKey, 'result:res-1')
  assert.equal(resRecords[0].task.blobKey, 'input:img-1')
  assert.equal(resRecords[0].task.base64, '')
  // 只写新成图 blob，不重复写已在 inputs 里的原图 blob
  assert.deepEqual(resBlobs.map(b => b.key), ['result:res-1'])

  const activeKeys = collectReferencedBlobKeys({
    inputs: imgRecords,
    'results-edit': resRecords,
    'results-generate': [],
  })
  assert.deepEqual([...activeKeys].sort(), ['input:img-1', 'result:res-1'])
})

test('mergeInterruptedRun rehydrates multi-reference tasks from restored inputs', () => {
  const resultsByMode = { edit: [], generate: [] }
  const merged = mergeInterruptedRun(
    {
      mode: 'edit',
      tasks: [{
        id: 'multi-1',
        name: '多图参考',
        mode: 'edit',
        referenceImages: [
          { id: 'img-1', name: 'a.png', mimeType: 'image/png', blobKey: 'input:img-1' },
          { id: 'img-2', name: 'b.jpg', mimeType: 'image/jpeg', blobKey: 'input:img-2' },
        ],
      }],
    },
    resultsByMode,
    [
      { id: 'img-1', base64: 'AA==', mimeType: 'image/png', previewUrl: 'blob:1' },
      { id: 'img-2', base64: '/9j/', mimeType: 'image/jpeg', previewUrl: 'blob:2' },
    ]
  )
  assert.equal(merged.addedCount, 1)
  assert.equal(resultsByMode.edit[0].task.referenceImages.length, 2)
  assert.equal(resultsByMode.edit[0].sourcePreviewUrl, 'blob:1')
})

test('workspace-prefixed blob-ref serialization isolates keys across workspaces', () => {
  const inputImg = {
    id: 'img-1',
    name: 'cat.jpg',
    size: 500,
    mimeType: 'image/jpeg',
    base64: '/9j/AA==',
  }
  const { records: imgA, blobEntries: blobsA } = serializeImagesAsBlobRefs([inputImg], { workspaceId: 'work' })
  assert.equal(imgA[0].blobKey, 'ws:work:input:img-1')
  assert.equal(blobsA[0].key, 'ws:work:input:img-1')

  const editRes = {
    id: 'res-1',
    imageId: 'img-1',
    name: 'cat.jpg',
    success: true,
    mimeType: 'image/png',
    base64: TINY_PNG_B64,
    sizeBytes: 68,
    task: { id: 'img-1', mode: 'edit', mimeType: 'image/jpeg', base64: '/9j/AA==', userPrompt: 'clean' },
  }
  const { records: resA, blobEntries: resBlobsA } = serializeResultsAsBlobRefs([editRes], new Set(['img-1']), { workspaceId: 'work' })
  assert.equal(resA[0].blobKey, 'ws:work:result:res-1')
  assert.equal(resA[0].task.blobKey, 'ws:work:input:img-1')
  assert.deepEqual(resBlobsA.map(b => b.key), ['ws:work:result:res-1'])

  const activeKeys = collectReferencedBlobKeys({
    inputs: imgA,
    'results-edit': resA,
    'results-generate': [],
    'active-run': { tasks: [{ id: 't1', imageId: 'img-2' }] },
  }, { workspaceId: 'work' })
  assert.deepEqual(
    [...activeKeys].sort(),
    ['ws:work:input:img-1', 'ws:work:input:img-2', 'ws:work:result:res-1']
  )
})

test('normalizeWorkspacesState ensures non-empty list and valid active workspace', () => {
  const empty = normalizeWorkspacesState(null, 'missing')
  assert.equal(empty.workspaces.length, 1)
  assert.equal(empty.workspaces[0].id, DEFAULT_WORKSPACE_ID)
  assert.equal(empty.workspaces[0].name, DEFAULT_WORKSPACE_NAME)
  assert.equal(empty.activeWorkspaceId, DEFAULT_WORKSPACE_ID)

  const normalized = normalizeWorkspacesState([
    { id: 'ws-a', name: '  工作  ', createdAt: 100 },
    { id: 'ws-a', name: '重复', createdAt: 200 },
    { id: 'ws-b', name: '爱好', createdAt: 300 },
    { id: '', name: '无效' },
  ], 'ws-b')
  assert.equal(normalized.workspaces.length, 2)
  assert.equal(normalized.workspaces[0].name, '工作')
  assert.equal(normalized.activeWorkspaceId, 'ws-b')

  const fallbackActive = normalizeWorkspacesState(normalized.workspaces, 'non-existent')
  assert.equal(fallbackActive.activeWorkspaceId, 'ws-a')
})

test('computeCacheStatsFromEntries sums across workspaces, excludes active, and avoids double-counting legacy', () => {
  const allEntries = {
    // Legacy entries for default workspace (should be ignored where ws:default:* exists)
    inputs: [{ id: 'old-i', size: 9999 }],
    'results-edit': [{ id: 'old-r', sizeBytes: 8888 }],
    // Namespaced default workspace
    [workspaceEntryKey(DEFAULT_WORKSPACE_ID, 'inputs')]: [{ id: 'i1', size: 1000 }],
    [workspaceEntryKey(DEFAULT_WORKSPACE_ID, 'results-edit')]: [{ id: 'r1', sizeBytes: 2000 }],
    [workspaceEntryKey(DEFAULT_WORKSPACE_ID, 'logs')]: [{ id: 'l1' }],
    // Second workspace
    [workspaceEntryKey('ws-hobby', 'inputs')]: [{ id: 'i2', size: 500 }, { id: 'i3', size: 600 }],
    [workspaceEntryKey('ws-hobby', 'results-generate')]: [{ id: 'g1', sizeBytes: 3000 }],
    [workspaceEntryKey('ws-hobby', 'prompt-history')]: [{ id: 'h1', text: 'sunset' }],
  }

  const total = computeCacheStatsFromEntries(allEntries)
  assert.equal(total.inputCount, 3)
  assert.equal(total.resultCount, 2)
  assert.equal(total.logCount, 1)
  assert.equal(total.historyCount, 1)
  assert.ok(total.totalBytes >= 7100)
  assert.ok(total.totalBytes < 10000)

  const excludingDefault = computeCacheStatsFromEntries(allEntries, { excludeWorkspaceId: DEFAULT_WORKSPACE_ID })
  assert.equal(excludingDefault.inputCount, 2)
  assert.equal(excludingDefault.resultCount, 1)
  assert.equal(excludingDefault.logCount, 0)
  assert.equal(excludingDefault.historyCount, 1)
  assert.ok(excludingDefault.totalBytes >= 4100)

  const withBlobTotal = computeCacheStatsFromEntries(allEntries, { blobTotalBytes: 12345 })
  assert.ok(withBlobTotal.totalBytes >= 12345)
})

test('mergeInterruptedRun recovers blob-only single and multi-reference tasks', () => {
  const blobA = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
  const blobB = new Blob([new Uint8Array([4, 5, 6])], { type: 'image/jpeg' })
  const resultsByMode = { edit: [], generate: [] }
  const merged = mergeInterruptedRun(
    {
      mode: 'edit',
      tasks: [
        { id: 'single-1', imageId: 'img-a', name: 'single.png', mode: 'edit' },
        {
          id: 'multi-blob',
          name: 'multi.png',
          mode: 'edit',
          referenceImages: [
            { id: 'img-a', name: 'a.png', mimeType: 'image/png', blobKey: 'input:img-a' },
            { id: 'img-b', name: 'b.jpg', mimeType: 'image/jpeg', blobKey: 'input:img-b' },
          ],
        },
      ],
    },
    resultsByMode,
    [
      { id: 'img-a', blob: blobA, base64: '', mimeType: 'image/png', previewUrl: 'blob:a' },
      { id: 'img-b', blob: blobB, base64: '', mimeType: 'image/jpeg', previewUrl: 'blob:b' },
    ]
  )
  assert.equal(merged.addedCount, 2)
  assert.equal(resultsByMode.edit[0].task.blob, blobA)
  assert.equal(resultsByMode.edit[0].error, '页面刷新中断，可点击重试')
  assert.equal(resultsByMode.edit[1].task.referenceImages.length, 2)
  assert.equal(resultsByMode.edit[1].task.referenceImages[0].blob, blobA)
  assert.equal(resultsByMode.edit[1].task.referenceImages[1].blob, blobB)
})

test('exportArchiveZip supports blob-only inputs and results without base64', async () => {
  const inputBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })
  const resultBlob = new Blob([new Uint8Array([255, 216, 255, 224])], { type: 'image/jpeg' })
  const archive = await exportArchiveZip({
    images: [{ id: 'i1', name: 'in.png', mimeType: 'image/png', blob: inputBlob, base64: '' }],
    editResults: [{ id: 'r1', name: 'out.jpg', success: true, mimeType: 'image/jpeg', blob: resultBlob, base64: '', sizeBytes: 4 }],
    generateResults: [],
    logs: [],
    promptHistory: [],
  })
  assert.equal(archive.fileCount, 2)
  const zip = await JSZip.loadAsync(await archive.blob.arrayBuffer())
  assert.ok(zip.file('inputs/in.png'))
  assert.ok(zip.file('results-edit/out.jpg'))
})

test('serializeImagesAsBlobRefs and collectReferencedBlobKeys persist maskBlob', () => {
  const maskBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' })
  const img = {
    id: 'img-mask-1',
    name: 'room.png',
    size: 123,
    mimeType: 'image/png',
    blob: new Blob([new Uint8Array([9, 8])], { type: 'image/png' }),
    maskBlob,
  }
  const { records, blobEntries } = serializeImagesAsBlobRefs([img], { workspaceId: 'ws1' })
  assert.equal(records[0].maskBlobKey, 'ws:ws1:mask:img-mask-1')
  assert.ok(blobEntries.some(e => e.key === 'ws:ws1:mask:img-mask-1' && e.blob === maskBlob))
  const refs = collectReferencedBlobKeys({ inputs: records }, { workspaceId: 'ws1' })
  assert.ok(refs.has('ws:ws1:input:img-mask-1'))
  assert.ok(refs.has('ws:ws1:mask:img-mask-1'))
})

test('collectAllEntriesReferencedBlobKeys protects all workspaces, legacy keys, active-run, and masks', () => {
  const allEntries = {
    // 旧版无前缀快照（默认工作区）
    'results-generate': [{ id: 'g-legacy', blobKey: 'result:g-legacy' }],
    inputs: [{ id: 'i-legacy', blobKey: 'input:i-legacy', maskBlobKey: 'mask:i-legacy' }],
    // 默认工作区新前缀快照
    [workspaceEntryKey(DEFAULT_WORKSPACE_ID, 'results-edit')]: [{ id: 'e-new', blobKey: 'ws:default:result:e-new' }],
    // 其他工作区快照与进行中任务
    [workspaceEntryKey('ws-2', 'inputs')]: [{ id: 'i2', blobKey: 'ws:ws-2:input:i2' }],
    [workspaceEntryKey('ws-2', 'active-run')]: { tasks: [{ id: 't1', imageId: 'i-running' }] },
  }

  const protectedKeys = collectAllEntriesReferencedBlobKeys(allEntries)
  assert.ok(protectedKeys.has('result:g-legacy'))
  assert.ok(protectedKeys.has('ws:default:result:g-legacy'))
  assert.ok(protectedKeys.has('input:i-legacy'))
  assert.ok(protectedKeys.has('ws:default:input:i-legacy'))
  assert.ok(protectedKeys.has('mask:i-legacy'))
  assert.ok(protectedKeys.has('ws:default:mask:i-legacy'))
  assert.ok(protectedKeys.has('ws:default:result:e-new'))
  assert.ok(protectedKeys.has('result:e-new'))
  assert.ok(protectedKeys.has('ws:ws-2:input:i2'))
  assert.ok(protectedKeys.has('ws:ws-2:input:i-running'))
})

test('serializeResults and serializeResultsAsBlobRefs preserve model and paramSnapshot metadata', () => {
  const paramSnapshot = {
    imageParamPreset: 'openai',
    openaiSize: '16:9',
    openaiResolution: '4K',
    openaiQuality: 'max',
  }
  const results = [{
    id: 'res-meta-1',
    imageId: 'img-1',
    name: 'gen.png',
    success: true,
    mimeType: 'image/png',
    blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
    task: {
      id: 't-meta-1',
      mode: 'generate',
      userPrompt: 'a crab hero',
      providerId: 'prov-1',
      model: 'gpt-image-2',
      modelName: 'GPT Image 2',
      apiMode: 'images',
      paramSnapshot,
    },
  }]

  const serialized = serializeResults(results)
  assert.equal(serialized[0].task.model, 'gpt-image-2')
  assert.equal(serialized[0].task.modelName, 'GPT Image 2')
  assert.equal(serialized[0].task.providerId, 'prov-1')
  assert.equal(serialized[0].task.apiMode, 'images')
  assert.deepEqual(serialized[0].task.paramSnapshot, paramSnapshot)

  const { records } = serializeResultsAsBlobRefs(results, new Set(), { workspaceId: 'default' })
  assert.equal(records[0].task.model, 'gpt-image-2')
  assert.deepEqual(records[0].task.paramSnapshot, paramSnapshot)
})
