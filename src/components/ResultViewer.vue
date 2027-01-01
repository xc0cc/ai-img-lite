<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { notify } from '../composables/useFeedback.js'
import { t } from '../i18n/index.js'
import { useDownload } from '../composables/useDownload.js'
import { copyImageResultToClipboard, copyTextToClipboard } from '../utils/clipboard.js'
import { diagnoseError, summarizeFailures } from '../utils/errorDiagnosis.js'
import { base64ToDataUrl, formatAspectRatio } from '../utils/image.js'
import {
  DEFAULT_DOWNLOAD_OPTIONS,
  DOWNLOAD_FIXED_PRESETS,
  DOWNLOAD_MAX_EDGE_PRESETS,
  DOWNLOAD_QUALITIES,
  formatExportFilename,
  normalizeDownloadOptions,
} from '../utils/imageExport.js'
import { useHorizontalGallery } from '../composables/useHorizontalGallery.js'
import { useLightboxZoom } from '../composables/useLightboxZoom.js'

const DOWNLOAD_OPTIONS_KEY = 'image-processor-download-options'
const RESULT_SORT_KEY = 'image-processor-result-sort'

function loadDownloadOptions() {
  try {
    const raw = localStorage.getItem(DOWNLOAD_OPTIONS_KEY)
    if (raw) return normalizeDownloadOptions(JSON.parse(raw))
  } catch { /* ignore */ }
  return { ...DEFAULT_DOWNLOAD_OPTIONS }
}

const props = defineProps({
  results: { type: Array, required: true },
  mode: { type: String, default: 'edit' },
  processing: { type: Boolean, default: false },
})
const emit = defineEmits(['retry', 'retry-all-failed', 'use-as-input', 'reuse-params', 'remove-item', 'remove-items', 'clear-failed', 'clear'])

const previewId = ref(null)
const compareMode = ref('single') // 'single' | 'side-by-side' | 'slider'
const sliderPos = ref(50)
const sliderDragging = ref(false)
const sliderStageRef = ref(null)
const lightboxBodyRef = ref(null)
const singleImgRef = ref(null)
const zoom = useLightboxZoom(lightboxBodyRef, singleImgRef)
const holdingOriginal = ref(false)

watch([previewId, compareMode], () => {
  zoom.reset()
})
const copyingImage = ref(false)
const filterMode = ref('all') // 'all' | 'success' | 'failed'
function loadSortOrder() {
  try {
    return localStorage.getItem(RESULT_SORT_KEY) === 'oldest' ? 'oldest' : 'newest'
  } catch {
    return 'newest'
  }
}
const sortOrder = ref(loadSortOrder()) // 'newest' | 'oldest'

function toggleSortOrder() {
  sortOrder.value = sortOrder.value === 'newest' ? 'oldest' : 'newest'
  try {
    localStorage.setItem(RESULT_SORT_KEY, sortOrder.value)
  } catch { /* ignore */ }
}
const selectedIds = ref(new Set())
const zipping = ref(false)
const downloadNotice = ref({ type: '', text: '' })
const downloadOptions = ref(loadDownloadOptions())
const showDownloadOptions = ref(false)
const downloadPopoverRef = ref(null)
const downloadPopoverBoxRef = ref(null)
const downloadPopoverPlacement = ref('down')

function updateDownloadPopoverPlacement(allowFlipDown = true) {
  const trigger = downloadPopoverRef.value
  if (!trigger || typeof window === 'undefined') return
  const rect = trigger.getBoundingClientRect()
  const spaceBelow = window.innerHeight - rect.bottom - 16
  const spaceAbove = rect.top - 72
  const needed = Math.max(downloadPopoverBoxRef.value?.offsetHeight || 0, 430) + 12
  if (spaceBelow < needed && spaceAbove > spaceBelow) {
    downloadPopoverPlacement.value = 'up'
  } else if (allowFlipDown) {
    downloadPopoverPlacement.value = 'down'
  }
}

async function toggleDownloadOptions() {
  const next = !showDownloadOptions.value
  if (next) {
    updateDownloadPopoverPlacement(true)
    showDownloadOptions.value = true
    await nextTick()
    updateDownloadPopoverPlacement(false)
  } else {
    showDownloadOptions.value = false
  }
}

watch([() => downloadOptions.value.sizeMode, () => downloadOptions.value.format], async () => {
  if (!showDownloadOptions.value) return
  await nextTick()
  updateDownloadPopoverPlacement(false)
})
const dimensionsMap = reactive({})
const { downloadImage, downloadAllZip } = useDownload()

watch(downloadOptions, (val) => {
  try {
    localStorage.setItem(DOWNLOAD_OPTIONS_KEY, JSON.stringify(normalizeDownloadOptions(val)))
  } catch { /* ignore */ }
}, { deep: true })

const hasCustomDownloadOptions = computed(() => {
  const opts = downloadOptions.value
  return opts.format !== 'original'
    || opts.sizeMode !== 'original'
    || Boolean(opts.includeOriginalInZip)
    || Boolean(opts.namePrefix?.trim())
})

const downloadOptionsSummary = computed(() => {
  const opts = downloadOptions.value
  const fmt = opts.format
  const fmtLabel = fmt === 'image/jpeg' ? 'JPG' : (fmt === 'image/webp' ? 'WebP' : (fmt === 'image/png' ? 'PNG' : ''))
  const qLabel = (fmt === 'image/jpeg' || fmt === 'image/webp') ? ` ${Math.round(opts.quality * 100)}%` : ''
  const sizeLabel = opts.sizeMode === 'maxEdge'
    ? `≤${opts.maxEdge}`
    : (opts.sizeMode === 'fixed' ? `${opts.fixedWidth}×${opts.fixedHeight}` : '')
  const origLabel = opts.includeOriginalInZip ? t('result.badgeOrig') : ''
  const prefixLabel = opts.namePrefix?.trim() ? t('result.badgePrefix') : ''
  return [fmtLabel ? `${fmtLabel}${qLabel}` : '', sizeLabel, origLabel, prefixLabel].filter(Boolean).join('·')
})

const customMaxEdgeOpen = ref(
  !DOWNLOAD_MAX_EDGE_PRESETS.includes(downloadOptions.value.maxEdge)
)

const isPresetMaxEdge = computed(() =>
  !customMaxEdgeOpen.value && DOWNLOAD_MAX_EDGE_PRESETS.includes(downloadOptions.value.maxEdge)
)

function selectMaxEdgePreset(edge) {
  customMaxEdgeOpen.value = false
  downloadOptions.value.maxEdge = edge
}

function enableCustomMaxEdge() {
  customMaxEdgeOpen.value = true
}

const activeFixedPresetKey = computed(() => {
  const w = downloadOptions.value.fixedWidth
  const h = downloadOptions.value.fixedHeight
  const found = DOWNLOAD_FIXED_PRESETS.find(p => p.width === w && p.height === h)
  return found ? found.key : 'custom'
})

const showCustomFixedInputs = ref(activeFixedPresetKey.value === 'custom')

function onFixedPresetChange(event) {
  const key = event?.target?.value
  if (key === 'custom') {
    showCustomFixedInputs.value = true
    return
  }
  const found = DOWNLOAD_FIXED_PRESETS.find(p => p.key === key)
  if (found) {
    showCustomFixedInputs.value = false
    downloadOptions.value.fixedWidth = found.width
    downloadOptions.value.fixedHeight = found.height
  }
}

function clampExportDim(field) {
  const num = Number(downloadOptions.value[field])
  downloadOptions.value[field] = Number.isFinite(num)
    ? Math.min(8192, Math.max(64, Math.round(num)))
    : 1024
}

const exportPreviewName = computed(() => {
  const mime = downloadOptions.value.format === 'original' ? 'image/png' : downloadOptions.value.format
  return formatExportFilename('photo.png', mime, downloadOptions.value, { mode: props.mode, index: 1 })
})

function resetDownloadOptions() {
  downloadOptions.value = { ...DEFAULT_DOWNLOAD_OPTIONS }
  customMaxEdgeOpen.value = false
  showCustomFixedInputs.value = false
}

function setDownloadOptions(nextOptions) {
  const normalized = normalizeDownloadOptions(nextOptions)
  downloadOptions.value = normalized
  try {
    localStorage.setItem(DOWNLOAD_OPTIONS_KEY, JSON.stringify(normalized))
  } catch { /* ignore */ }
}

defineExpose({
  getDownloadOptions: () => normalizeDownloadOptions(downloadOptions.value),
  setDownloadOptions,
})

function onImageLoad(result, event) {
  const img = event?.target
  if (!result?.id || !img?.naturalWidth || !img?.naturalHeight) return
  dimensionsMap[result.id] = { width: img.naturalWidth, height: img.naturalHeight }
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return ''
  if (ms < 59950) return `${(ms / 1000).toFixed(1)}s`
  const totalSec = Math.round(ms / 1000)
  return `${Math.floor(totalSec / 60)}m ${String(totalSec % 60).padStart(2, '0')}s`
}

function resultDimText(r) {
  const d = dimensionsMap[r?.id]
  return d ? `${d.width}×${d.height}` : ''
}

function resultDimWithRatioText(r) {
  const d = dimensionsMap[r?.id]
  if (!d) return ''
  const ratio = formatAspectRatio(d.width, d.height)
  return ratio ? `${d.width}×${d.height} (${ratio})` : `${d.width}×${d.height}`
}

function resultSizeText(r) {
  return formatBytes(r?.sizeBytes)
}

function resultFormatLabel(r) {
  const mime = String(r?.mimeType || '').toLowerCase()
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'JPG'
  if (mime.includes('webp')) return 'WEBP'
  if (mime.includes('svg')) return 'SVG'
  if (mime.includes('gif')) return 'GIF'
  if (mime.includes('png')) return 'PNG'
  return ''
}

function lightboxSpecText(r) {
  if (!r) return ''
  return [resultDimWithRatioText(r), resultFormatLabel(r), resultSizeText(r), formatDuration(r.durationMs)]
    .filter(Boolean)
    .join(' · ')
}

function getFailureDiagnosis(r) {
  return diagnoseError(r?.error, r?.statusCode)
}

const successResults = computed(() => props.results.filter(r => r.success))
const failedResults = computed(() => props.results.filter(r => !r.success && !r.retrying))
const retryableFailedCount = computed(() => failedResults.value.length)
const failureSummary = computed(() => summarizeFailures(props.results))

const filteredResults = computed(() => {
  let list = props.results
  if (filterMode.value === 'success') list = successResults.value
  else if (filterMode.value === 'failed') list = failedResults.value
  return sortOrder.value === 'newest' ? [...list].reverse() : list
})

const scrollRef = ref(null)
const {
  canScrollLeft,
  canScrollRight,
  updateScrollState,
  onGalleryWheel,
  scrollByStep,
} = useHorizontalGallery(scrollRef, () => [filteredResults.value.length, filterMode.value, props.mode, sortOrder.value])

watch(
  () => [filteredResults.value[0]?.id, props.results.length],
  async ([newId, newLen], [oldId, oldLen]) => {
    if (sortOrder.value !== 'newest' || !newId || newId === oldId || newLen < oldLen) return
    await nextTick()
    if (scrollRef.value && scrollRef.value.scrollLeft > 0) {
      scrollRef.value.scrollTo({ left: 0, behavior: 'smooth' })
    }
  }
)

const visibleSuccessResults = computed(() => filteredResults.value.filter(r => r.success))

const selectedSuccessResults = computed(() =>
  successResults.value.filter(r => selectedIds.value.has(r.id))
)

const allVisibleSelected = computed(() =>
  visibleSuccessResults.value.length > 0
  && visibleSuccessResults.value.every(r => selectedIds.value.has(r.id))
)

const navigableResults = computed(() =>
  visibleSuccessResults.value.length ? visibleSuccessResults.value : successResults.value
)

const previewIndex = computed(() => {
  if (!previewId.value) return -1
  return navigableResults.value.findIndex(r => r.id === previewId.value)
})

const previewItem = computed(() => {
  if (previewIndex.value < 0) return null
  return navigableResults.value[previewIndex.value] || null
})

const previewIsSelected = computed(() =>
  Boolean(previewItem.value && selectedIds.value.has(previewItem.value.id))
)

const previewSourceUrl = computed(() => {
  const item = previewItem.value
  if (!item) return ''
  if (item.sourcePreviewUrl) return item.sourcePreviewUrl
  const task = item.task
  if (!task || task.mode === 'generate') return ''
  if (task.previewUrl) return task.previewUrl
  if (task.dataUrl) return task.dataUrl
  if (task.base64) return base64ToDataUrl(task.base64, task.mimeType || 'image/png')
  if (Array.isArray(task.referenceImages) && task.referenceImages[0]) {
    const ref0 = task.referenceImages[0]
    if (ref0.previewUrl) return ref0.previewUrl
    if (ref0.base64) return base64ToDataUrl(ref0.base64, ref0.mimeType || 'image/png')
  }
  return ''
})

const hasCompareSource = computed(() => Boolean(previewSourceUrl.value))
const previewPrompt = computed(() => String(previewItem.value?.task?.userPrompt || '').trim())

function qualityLabel(q) {
  if (q === 'low' || q === 'medium' || q === 'high' || q === 'xhigh' || q === 'max') {
    return t(`result.qualityTag.${q}`)
  }
  return q
}

const previewParamTags = computed(() => {
  const task = previewItem.value?.task
  if (!task || typeof task !== 'object') return []
  const tags = []
  const modelLabel = task.modelName || task.model
  if (modelLabel) tags.push(modelLabel)
  if (task.apiMode === 'chat') tags.push('Chat')
  else if (task.apiMode === 'images') tags.push('Images')

  const snap = task.paramSnapshot || null
  const opts = task.imageOptions || {}
  if (snap?.imageParamPreset === 'openai') {
    if (snap.openaiSize && snap.openaiSize !== 'auto') tags.push(snap.openaiSize)
    if (snap.openaiResolution) tags.push(snap.openaiResolution)
    if (snap.openaiQuality && snap.openaiQuality !== 'auto') {
      tags.push(qualityLabel(snap.openaiQuality))
    }
    if (snap.openaiBackground === 'transparent') tags.push(t('result.transparentTag'))
    if (snap.openaiOutputFormat && snap.openaiOutputFormat !== 'auto') {
      tags.push(String(snap.openaiOutputFormat).toUpperCase())
    }
  } else if (snap?.imageParamPreset === 'google') {
    if (snap.googleAspectRatio && snap.googleAspectRatio !== 'auto') tags.push(snap.googleAspectRatio)
    if (snap.googleImageSize && snap.googleImageSize !== 'auto') tags.push(snap.googleImageSize)
  } else {
    if (opts.aspectRatio && opts.aspectRatio !== 'auto') tags.push(opts.aspectRatio)
    if (opts.size && opts.size !== 'auto') tags.push(opts.size)
    if (opts.imageSize && opts.imageSize !== 'auto') tags.push(opts.imageSize)
    if (opts.quality && opts.quality !== 'auto') {
      tags.push(qualityLabel(opts.quality))
    }
    if (opts.background === 'transparent') tags.push(t('result.transparentTag'))
    if (opts.outputFormat && opts.outputFormat !== 'auto') {
      tags.push(String(opts.outputFormat).toUpperCase())
    }
  }
  return tags
})

const canReusePreviewParams = computed(() => {
  const task = previewItem.value?.task
  if (!task || typeof task !== 'object') return false
  return Boolean(task.userPrompt || task.model || task.paramSnapshot || task.imageOptions)
})

function handleReuseParamsFromLightbox(item) {
  if (!item || props.processing) return
  emit('reuse-params', item)
  closePreview()
}

async function copyPreviewPrompt() {
  if (!previewPrompt.value) return
  try {
    await copyTextToClipboard(previewPrompt.value)
    notify.success(t('result.copiedPrompt'))
  } catch {
    notify.error(t('result.copyPromptFailed'))
  }
}

async function handleCopyImage(item) {
  if (!item?.success || copyingImage.value) return
  copyingImage.value = true
  try {
    await copyImageResultToClipboard(item)
    notify.success(t('result.copiedImage'))
  } catch (e) {
    notify.error(e?.message || t('result.copyImageFailed'))
  } finally {
    copyingImage.value = false
  }
}

function updateSliderFromPointer(e) {
  const stage = sliderStageRef.value
  if (!stage) return
  const rect = stage.getBoundingClientRect()
  if (!rect.width) return
  const pct = ((e.clientX - rect.left) / rect.width) * 100
  sliderPos.value = Math.min(100, Math.max(0, Math.round(pct * 10) / 10))
}

function onSliderPointerDown(e) {
  sliderDragging.value = true
  e.currentTarget?.setPointerCapture?.(e.pointerId)
  updateSliderFromPointer(e)
}

function onSliderPointerMove(e) {
  if (!sliderDragging.value) return
  updateSliderFromPointer(e)
}

function onSliderPointerUp(e) {
  if (!sliderDragging.value) return
  sliderDragging.value = false
  e.currentTarget?.releasePointerCapture?.(e.pointerId)
}

function cycleCompareMode() {
  if (!hasCompareSource.value) return
  if (compareMode.value === 'single') {
    sliderPos.value = 50
    compareMode.value = 'slider'
  } else if (compareMode.value === 'slider') {
    compareMode.value = 'side-by-side'
  } else {
    compareMode.value = 'single'
  }
}

watch(() => props.results, (list) => {
  const validSuccessIds = new Set(list.filter(r => r.success).map(r => r.id))
  const next = new Set()
  for (const id of selectedIds.value) {
    if (validSuccessIds.has(id)) next.add(id)
  }
  if (next.size !== selectedIds.value.size) {
    selectedIds.value = next
  }
  if (previewId.value && !validSuccessIds.has(previewId.value)) {
    previewId.value = null
  }
  for (const key of Object.keys(dimensionsMap)) {
    if (!validSuccessIds.has(key)) delete dimensionsMap[key]
  }
}, { deep: true })

watch(() => props.mode, () => {
  filterMode.value = 'all'
  selectedIds.value = new Set()
  previewId.value = null
  clearNotice()
})

watch(previewItem, (item) => {
  document.body.style.overflow = item ? 'hidden' : ''
  holdingOriginal.value = false
  sliderDragging.value = false
  if (!item || !previewSourceUrl.value) {
    compareMode.value = 'single'
  }
})

function clearNotice() {
  downloadNotice.value = { type: '', text: '' }
}

function clearAll() {
  previewId.value = null
  selectedIds.value = new Set()
  filterMode.value = 'all'
  clearNotice()
  emit('clear')
}

function dataUrl(r) {
  if (!r) return ''
  if (r.previewUrl) return r.previewUrl
  if (r.base64) return base64ToDataUrl(r.base64, r.mimeType)
  if (r.url) return r.url
  return ''
}

function toggleSelect(id) {
  const next = new Set(selectedIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selectedIds.value = next
}

function toggleSelectAllVisible() {
  const next = new Set(selectedIds.value)
  if (allVisibleSelected.value) {
    for (const r of visibleSuccessResults.value) next.delete(r.id)
  } else {
    for (const r of visibleSuccessResults.value) next.add(r.id)
  }
  selectedIds.value = next
}

function clearSelection() {
  selectedIds.value = new Set()
}

async function handleDownloadOne(r) {
  clearNotice()
  const idx = successResults.value.findIndex(item => item.id === r?.id)
  const res = await downloadImage(r, downloadOptions.value, {
    mode: props.mode,
    index: idx >= 0 ? idx + 1 : 1,
  })
  if (res && !res.ok) {
    downloadNotice.value = {
      type: res.openedInNewTab ? 'warning' : 'error',
      text: res.error || t('result.downloadFailed'),
    }
  }
}

async function handleDownloadZip() {
  if (zipping.value) return
  clearNotice()
  const target = selectedSuccessResults.value.length ? selectedSuccessResults.value : props.results
  zipping.value = true
  try {
    const { added, failed } = await downloadAllZip(target, downloadOptions.value, { mode: props.mode })
    if (failed.length > 0) {
      downloadNotice.value = {
        type: 'warning',
        text: t('result.zipPartialFailed', { added, failed: failed.length }),
      }
    } else {
      notify.success(t('result.zipSuccess', { count: added }))
    }
  } catch (e) {
    downloadNotice.value = {
      type: 'error',
      text: e?.message || t('result.zipFailed'),
    }
  } finally {
    zipping.value = false
  }
}

function openPreview(r) {
  if (!r.success) return
  previewId.value = r.id
  holdingOriginal.value = false
  sliderPos.value = 50
}

function closePreview() {
  previewId.value = null
  holdingOriginal.value = false
  sliderDragging.value = false
  compareMode.value = 'single'
}

function stepPreview(delta) {
  const list = navigableResults.value
  if (list.length <= 1 || previewIndex.value < 0) return
  const nextIndex = (previewIndex.value + delta + list.length) % list.length
  previewId.value = list[nextIndex].id
  holdingOriginal.value = false
}

function handleUseAsInputFromLightbox(item) {
  emit('use-as-input', item)
  closePreview()
}

function isEditableTarget(el) {
  return Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable))
}

function onClickOutsideDownloadPopover(e) {
  if (!showDownloadOptions.value) return
  if (downloadPopoverRef.value && !downloadPopoverRef.value.contains(e.target)) {
    showDownloadOptions.value = false
  }
}

function onKeydown(e) {
  if (e.key === 'Escape' && showDownloadOptions.value && !previewItem.value) {
    showDownloadOptions.value = false
    return
  }
  if (!previewItem.value) return
  if (e.key === 'Escape') {
    closePreview()
    return
  }
  if (isEditableTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return

  if (e.key === 'ArrowLeft') {
    e.preventDefault()
    stepPreview(-1)
  } else if (e.key === 'ArrowRight') {
    e.preventDefault()
    stepPreview(1)
  } else if (e.code === 'Space' && hasCompareSource.value && compareMode.value === 'single') {
    e.preventDefault()
    holdingOriginal.value = true
  } else if (e.key === 's' || e.key === 'S') {
    e.preventDefault()
    toggleSelect(previewItem.value.id)
  } else if (e.key === 'd' || e.key === 'D') {
    e.preventDefault()
    handleDownloadOne(previewItem.value)
  } else if (e.key === 'c' || e.key === 'C') {
    e.preventDefault()
    handleCopyImage(previewItem.value)
  } else if ((e.key === 'b' || e.key === 'B') && hasCompareSource.value) {
    e.preventDefault()
    cycleCompareMode()
  }
}

function handleClearFailed() {
  emit('clear-failed')
  if (filterMode.value === 'failed') {
    filterMode.value = 'all'
  }
}

function handleRemoveItem(item) {
  if (!item || props.processing || item.retrying) return
  if (selectedIds.value.has(item.id)) {
    const next = new Set(selectedIds.value)
    next.delete(item.id)
    selectedIds.value = next
  }
  if (previewId.value === item.id) {
    closePreview()
  }
  emit('remove-item', item)
}

function handleRemoveFromLightbox(item) {
  if (!item || props.processing || item.retrying) return
  const list = navigableResults.value
  const idx = list.findIndex(r => r.id === item.id)
  const remaining = list.filter(r => r.id !== item.id)
  const nextId = remaining.length
    ? remaining[Math.min(Math.max(idx, 0), remaining.length - 1)].id
    : null
  if (selectedIds.value.has(item.id)) {
    const next = new Set(selectedIds.value)
    next.delete(item.id)
    selectedIds.value = next
  }
  if (nextId) {
    previewId.value = nextId
    holdingOriginal.value = false
    sliderDragging.value = false
  } else {
    closePreview()
  }
  emit('remove-item', item)
}

function handleRemoveSelected() {
  if (props.processing || !selectedSuccessResults.value.length) return
  const items = [...selectedSuccessResults.value]
  const idSet = new Set(items.map(item => item.id))
  selectedIds.value = new Set()
  if (previewId.value && idSet.has(previewId.value)) {
    closePreview()
  }
  emit('remove-items', items)
}

function onKeyup(e) {
  if (e.code === 'Space' && holdingOriginal.value) {
    holdingOriginal.value = false
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('keyup', onKeyup)
  document.addEventListener('pointerdown', onClickOutsideDownloadPopover)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('keyup', onKeyup)
  document.removeEventListener('pointerdown', onClickOutsideDownloadPopover)
  document.body.style.overflow = ''
})
</script>

<template>
  <div class="panel results-panel" :class="{ 'is-empty': !results.length, 'is-generate': mode === 'generate' }">
    <div class="results-header">
      <div class="results-header-left">
        <h2>
          {{ t('result.heading') }}
          <span class="count-pill">{{ results.length ? `${successResults.length}/${results.length}` : '0' }}</span>
        </h2>
        <slot name="progress" />
      </div>
      <div v-if="results.length" class="results-actions">
        <button
          v-if="retryableFailedCount > 0"
          type="button"
          class="btn btn-retry"
          :disabled="processing"
          @click="emit('retry-all-failed')"
        >
          {{ t('result.retryFailed', { count: retryableFailedCount }) }}
        </button>
        <button
          v-if="failedResults.length > 0"
          type="button"
          class="btn btn-clear"
          :disabled="processing"
          @click="handleClearFailed"
        >
          {{ t('result.clearFailed', { count: failedResults.length }) }}
        </button>
        <button
          v-if="selectedSuccessResults.length > 0"
          type="button"
          class="btn btn-clear"
          :disabled="processing"
          @click="handleRemoveSelected"
        >
          {{ t('result.deleteSelected', { count: selectedSuccessResults.length }) }}
        </button>
        <button
          v-if="selectedSuccessResults.length > 0"
          type="button"
          class="btn btn-secondary"
          @click="clearSelection"
        >
          {{ t('result.deselect') }}
        </button>

        <div v-if="successResults.length > 0" ref="downloadPopoverRef" class="download-options-wrap">
          <button
            type="button"
            class="btn btn-secondary btn-download-opts"
            :class="{ active: hasCustomDownloadOptions }"
            :aria-expanded="showDownloadOptions"
            :title="t('result.outputSettingsTitle')"
            @click="toggleDownloadOptions"
          >
            <span>{{ t('result.outputSettingsBtn') }}</span>
            <span v-if="downloadOptionsSummary" class="download-opts-badge">{{ downloadOptionsSummary }}</span>
          </button>

          <div
            v-if="showDownloadOptions"
            ref="downloadPopoverBoxRef"
            class="download-options-popover"
            :class="{ 'is-up': downloadPopoverPlacement === 'up' }"
            role="dialog"
            :aria-label="t('result.outputSettingsAria')"
          >
            <div class="dl-opt-head">
              <strong>{{ t('result.outputSettingsHeading') }}</strong>
              <button v-if="hasCustomDownloadOptions" type="button" class="text-link-action" @click="resetDownloadOptions">{{ t('common.reset') }}</button>
            </div>
            <div class="dl-opt-row">
              <label for="dl-format-select">{{ t('result.outputFormatLabel') }}</label>
              <select id="dl-format-select" v-model="downloadOptions.format">
                <option value="original">{{ t('result.formatOriginal') }}</option>
                <option value="image/jpeg">{{ t('result.formatJpeg') }}</option>
                <option value="image/webp">{{ t('result.formatWebp') }}</option>
                <option value="image/png">{{ t('result.formatPng') }}</option>
              </select>
            </div>
            <div v-if="downloadOptions.format === 'image/jpeg' || downloadOptions.format === 'image/webp'" class="dl-opt-row">
              <label>{{ t('result.qualityLabel') }}<span class="dl-label-hint">{{ t('result.qualityHint') }}</span></label>
              <div class="dl-quality-chips">
                <button
                  v-for="q in DOWNLOAD_QUALITIES"
                  :key="q"
                  type="button"
                  class="dl-quality-chip"
                  :class="{ active: Math.abs(downloadOptions.quality - q) < 0.01 }"
                  @click="downloadOptions.quality = q"
                >{{ Math.round(q * 100) }}%</button>
              </div>
            </div>

            <div class="dl-opt-row">
              <label>{{ t('result.sizeLabel') }}</label>
              <div class="dl-segmented" role="group" :aria-label="t('result.sizeModeAria')">
                <button
                  type="button"
                  :class="{ active: downloadOptions.sizeMode === 'original' }"
                  @click="downloadOptions.sizeMode = 'original'"
                >{{ t('result.sizeOriginal') }}</button>
                <button
                  type="button"
                  :class="{ active: downloadOptions.sizeMode === 'maxEdge' }"
                  @click="downloadOptions.sizeMode = 'maxEdge'"
                >{{ t('result.sizeMaxEdge') }}</button>
                <button
                  type="button"
                  :class="{ active: downloadOptions.sizeMode === 'fixed' }"
                  @click="downloadOptions.sizeMode = 'fixed'"
                >{{ t('result.sizeFixed') }}</button>
              </div>

              <template v-if="downloadOptions.sizeMode === 'maxEdge'">
                <div class="dl-quality-chips">
                  <button
                    v-for="edge in DOWNLOAD_MAX_EDGE_PRESETS"
                    :key="edge"
                    type="button"
                    class="dl-quality-chip"
                    :class="{ active: isPresetMaxEdge && downloadOptions.maxEdge === edge }"
                    @click="selectMaxEdgePreset(edge)"
                  >{{ edge }}</button>
                  <button
                    type="button"
                    class="dl-quality-chip"
                    :class="{ active: customMaxEdgeOpen || !isPresetMaxEdge }"
                    @click="enableCustomMaxEdge"
                  >{{ t('result.custom') }}</button>
                </div>
                <div v-if="customMaxEdgeOpen || !isPresetMaxEdge" class="dl-size-custom-row">
                  <span>{{ t('result.maxEdgePrefix') }}</span>
                  <input
                    v-model.number="downloadOptions.maxEdge"
                    type="number"
                    min="64"
                    max="8192"
                    :aria-label="t('result.customMaxEdgeAria')"
                    @change="clampExportDim('maxEdge')"
                    @blur="clampExportDim('maxEdge')"
                  />
                  <span>px</span>
                </div>
                <span class="dl-opt-hint">{{ t('result.maxEdgeHint') }}</span>
              </template>

              <template v-else-if="downloadOptions.sizeMode === 'fixed'">
                <select :value="showCustomFixedInputs ? 'custom' : activeFixedPresetKey" :aria-label="t('result.fixedPresetAria')" @change="onFixedPresetChange">
                  <option v-for="preset in DOWNLOAD_FIXED_PRESETS" :key="preset.key" :value="preset.key">
                    {{ preset.label }}
                  </option>
                  <option value="custom">{{ t('result.customWH') }}</option>
                </select>
                <div v-if="showCustomFixedInputs" class="dl-size-custom-row">
                  <input
                    v-model.number="downloadOptions.fixedWidth"
                    type="number"
                    min="64"
                    max="8192"
                    :aria-label="t('result.customWidthAria')"
                    @change="clampExportDim('fixedWidth')"
                    @blur="clampExportDim('fixedWidth')"
                  />
                  <span>×</span>
                  <input
                    v-model.number="downloadOptions.fixedHeight"
                    type="number"
                    min="64"
                    max="8192"
                    :aria-label="t('result.customHeightAria')"
                    @change="clampExportDim('fixedHeight')"
                    @blur="clampExportDim('fixedHeight')"
                  />
                  <span>px</span>
                </div>
                <div class="dl-segmented dl-segmented-2" role="group" :aria-label="t('result.fitModeAria')">
                  <button
                    type="button"
                    :class="{ active: downloadOptions.fitMode === 'cover' }"
                    @click="downloadOptions.fitMode = 'cover'"
                  >{{ t('result.fitCover') }}</button>
                  <button
                    type="button"
                    :class="{ active: downloadOptions.fitMode === 'contain' }"
                    @click="downloadOptions.fitMode = 'contain'"
                  >{{ t('result.fitContain') }}</button>
                </div>
              </template>
            </div>

            <div class="dl-opt-row">
              <label for="dl-prefix-input">{{ t('result.prefixLabel') }}</label>
              <input
                id="dl-prefix-input"
                v-model="downloadOptions.namePrefix"
                type="text"
                :placeholder="t('result.prefixPlaceholder')"
                maxlength="60"
              />
              <span class="dl-opt-hint">{{ t('result.prefixHint') }}</span>
              <span class="dl-opt-preview">{{ t('result.prefixPreview', { name: exportPreviewName }) }}</span>
            </div>

            <label class="dl-checkbox-row">
              <input v-model="downloadOptions.includeOriginalInZip" type="checkbox" />
              <span v-html="t('result.includeOriginalZip')"></span>
            </label>
          </div>
        </div>

        <button
          v-if="successResults.length > 0"
          type="button"
          class="btn btn-primary"
          :disabled="zipping"
          @click="handleDownloadZip"
        >
          <template v-if="zipping">{{ t('cache.exporting') }}</template>
          <template v-else-if="selectedSuccessResults.length > 0">{{ t('result.zipBtnSelected', { count: selectedSuccessResults.length }) }}</template>
          <template v-else>{{ t('result.zipBtnAll') }}</template>
        </button>
        <button type="button" class="btn btn-clear" :disabled="processing" @click="clearAll">{{ t('result.clearResults') }}</button>
      </div>
    </div>

    <div class="results-toolbar">
      <div class="filter-pills" role="tablist" :aria-label="t('result.filterAria')">
        <button
          type="button"
          class="filter-pill"
          :class="{ active: filterMode === 'all' }"
          @click="filterMode = 'all'"
        >
          {{ t('result.filterAll', { count: results.length }) }}
        </button>
        <button
          type="button"
          class="filter-pill"
          :class="{ active: filterMode === 'success' }"
          @click="filterMode = 'success'"
        >
          {{ t('result.filterSuccess', { count: successResults.length }) }}
        </button>
        <button
          type="button"
          class="filter-pill"
          :class="{ active: filterMode === 'failed' }"
          @click="filterMode = 'failed'"
        >
          {{ t('result.filterFailed', { count: failedResults.length }) }}
        </button>
      </div>

      <div class="results-toolbar-right">
        <button
          v-if="results.length > 1"
          type="button"
          class="text-link-action"
          :title="sortOrder === 'newest' ? t('result.sortNewestTitle') : t('result.sortOldestTitle')"
          @click="toggleSortOrder"
        >
          {{ sortOrder === 'newest' ? t('result.sortNewest') : t('result.sortOldest') }}
        </button>
        <button
          v-if="visibleSuccessResults.length > 0"
          type="button"
          class="text-link-action"
          @click="toggleSelectAllVisible"
        >
          {{ allVisibleSelected ? t('result.deselectAll') : t('result.selectAllVisible', { count: visibleSuccessResults.length }) }}
        </button>
      </div>
    </div>

    <div v-if="failureSummary.totalFailed > 0" class="failure-diagnosis-bar" role="status">
      <div class="failure-diag-tags">
        <span class="failure-diag-title">{{ t('result.failureDiagTitle') }}</span>
        <span
          v-for="item in failureSummary.items"
          :key="item.key"
          class="failure-diag-chip"
          :class="`diag-${item.key}`"
          :title="item.hint"
        >
          {{ item.label }} {{ item.count }}
        </span>
      </div>
      <span v-if="failureSummary.primaryHint" class="failure-diag-hint">{{ failureSummary.primaryHint }}</span>
    </div>

    <div v-if="!results.length" :key="`empty-${mode}`" class="results-empty mode-soft-fade">
      <div class="results-empty-icon" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="3" width="18" height="18" rx="3" />
          <circle cx="8.5" cy="8.5" r="1.5" />
          <path d="m21 15-5-5L5 21" />
        </svg>
      </div>
      <p>{{ mode === 'generate' ? t('result.emptyGenerate') : t('result.emptyEdit') }}</p>
    </div>

    <div v-if="results.length && downloadNotice.text" class="download-notice" :class="downloadNotice.type" role="status">
      <span>{{ downloadNotice.text }}</span>
      <button type="button" class="download-notice-close" :aria-label="t('result.closeNoticeAria')" @click="clearNotice">×</button>
    </div>

    <div v-if="results.length" :key="`strip-${mode}`" class="gallery-strip mode-soft-fade">
      <button
        v-if="mode === 'edit' && canScrollLeft"
        type="button"
        class="gallery-arrow gallery-arrow-left"
        :aria-label="t('gallery.scrollLeftAria')"
        @click="scrollByStep(-1)"
      >‹</button>
      <div
        ref="scrollRef"
        class="gallery-scroll"
        @wheel="mode === 'edit' ? onGalleryWheel($event) : undefined"
        @scroll="updateScrollState"
      >
      <div v-if="filteredResults.length" class="gallery" :class="{ 'has-selection': selectedSuccessResults.length > 0 }">
      <div
        v-for="r in filteredResults"
        :key="r.id"
        class="gallery-item"
        :class="{
          error: !r.success && !r.retrying,
          retrying: r.retrying,
          selected: r.success && selectedIds.has(r.id),
        }"
      >
        <template v-if="r.success">
          <div class="gallery-thumb-wrap clickable" @click="openPreview(r)">
            <img :src="dataUrl(r)" :alt="r.name" @load="onImageLoad(r, $event)" />
            <span v-if="r.durationMs != null" class="result-duration-pill">{{ formatDuration(r.durationMs) }}</span>
            <button
              type="button"
              class="result-remove-btn"
              :disabled="processing"
              :aria-label="t('result.removeResultAria', { name: r.name })"
              :title="t('result.removeResultTitle')"
              @click.stop="handleRemoveItem(r)"
            >×</button>
            <div v-if="resultDimText(r) || resultSizeText(r)" class="result-meta-bar">
              <span>{{ resultDimText(r) }}</span>
              <span>{{ resultSizeText(r) }}</span>
            </div>
            <label
              class="select-check"
              :class="{ checked: selectedIds.has(r.id) }"
              :aria-label="t('result.selectResultAria', { name: r.name })"
              @click.stop
            >
              <input
                type="checkbox"
                :checked="selectedIds.has(r.id)"
                @change="toggleSelect(r.id)"
              />
              <span class="select-check-box"></span>
            </label>
          </div>
          <div class="gallery-info result-footer">
            <span class="gallery-name" :title="r.name">{{ r.name }}</span>
            <div class="result-card-actions">
              <button type="button" class="btn btn-small" @click="handleDownloadOne(r)">{{ t('common.download') }}</button>
              <button type="button" class="btn btn-small btn-secondary-soft" :title="t('result.useAsInputTitle')" @click="emit('use-as-input', r)">{{ t('result.useAsInputShort') }}</button>
              <button type="button" class="btn btn-small btn-retry" :disabled="processing" @click="emit('retry', r)">{{ t('common.retry') }}</button>
            </div>
          </div>
        </template>
        <template v-else-if="r.retrying">
          <div class="retrying-placeholder">
            <span class="retrying-icon">…</span>
            <p class="retrying-msg">{{ r.error || t('common.requesting') }}</p>
          </div>
          <div class="gallery-info result-footer">
            <span class="gallery-name" :title="r.name">{{ r.name }}</span>
            <div class="result-card-actions">
              <button type="button" class="btn btn-small btn-retry" disabled>{{ t('common.retrying') }}</button>
            </div>
          </div>
        </template>
        <template v-else>
          <div class="error-placeholder" :title="r.error">
            <span class="error-diag-badge" :class="`diag-${getFailureDiagnosis(r).key}`">
              {{ getFailureDiagnosis(r).label }}
            </span>
            <p class="error-msg">{{ r.error }}</p>
          </div>
          <div class="gallery-info result-footer">
            <span class="gallery-name" :title="r.name">{{ r.name }}</span>
            <div class="result-card-actions">
              <button type="button" class="btn btn-small btn-retry" :disabled="processing" @click="emit('retry', r)">{{ t('common.retry') }}</button>
              <button type="button" class="btn btn-small btn-danger-soft" :disabled="processing" @click="handleRemoveItem(r)">{{ t('common.remove') }}</button>
            </div>
          </div>
        </template>
      </div>
      </div>
      <p v-else class="filter-empty">{{ t('result.filterEmpty') }}</p>
      </div>
      <button
        v-if="mode === 'edit' && canScrollRight"
        type="button"
        class="gallery-arrow gallery-arrow-right"
        :aria-label="t('gallery.scrollRightAria')"
        @click="scrollByStep(1)"
      >›</button>
    </div>

    <div v-if="previewItem" class="lightbox-overlay" @click.self="closePreview">
      <div class="lightbox-dialog" role="dialog" aria-modal="true" :aria-label="previewItem.name">
        <div class="lightbox-topbar">
          <div class="lightbox-meta">
            <span class="lightbox-title" :title="previewItem.name">{{ previewItem.name }}</span>
            <span v-if="lightboxSpecText(previewItem)" class="lightbox-spec-pill">
              {{ lightboxSpecText(previewItem) }}
            </span>
            <span v-if="navigableResults.length > 1" class="count-pill">
              {{ previewIndex + 1 }} / {{ navigableResults.length }}
            </span>
            <button
              type="button"
              class="btn btn-small"
              :class="previewIsSelected ? 'btn-active-pill' : 'btn-secondary-soft'"
              :title="t('result.selectHotkeyTitle')"
              @click="toggleSelect(previewItem.id)"
            >
              {{ previewIsSelected ? t('result.selectedCheck') : t('result.selectCheck') }}
            </button>
          </div>
          <div v-if="hasCompareSource" class="lightbox-compare-controls">
            <button
              type="button"
              class="btn btn-small"
              :class="{ 'btn-active-pill': compareMode === 'slider' }"
              @click="compareMode = compareMode === 'slider' ? 'single' : 'slider'"
            >
              {{ compareMode === 'slider' ? t('result.exitSlider') : t('result.enterSlider') }}
            </button>
            <button
              type="button"
              class="btn btn-small"
              :class="{ 'btn-active-pill': compareMode === 'side-by-side' }"
              @click="compareMode = compareMode === 'side-by-side' ? 'single' : 'side-by-side'"
            >
              {{ compareMode === 'side-by-side' ? t('result.exitSideBySide') : t('result.enterSideBySide') }}
            </button>
            <button
              v-if="compareMode === 'single'"
              type="button"
              class="btn btn-small btn-secondary-soft"
              :title="t('result.holdOriginalTitle')"
              @pointerdown="holdingOriginal = true"
              @pointerup="holdingOriginal = false"
              @pointerleave="holdingOriginal = false"
              @pointercancel="holdingOriginal = false"
            >
              {{ holdingOriginal ? t('result.holdingOriginal') : t('result.holdOriginal') }}
            </button>
          </div>
        </div>

        <div
          ref="lightboxBodyRef"
          class="lightbox-body"
          :class="{
            'is-compare': compareMode === 'side-by-side' && hasCompareSource,
            'is-zoom-stage': compareMode === 'single',
            'is-zoomed': compareMode === 'single' && zoom.isZoomed.value,
            'is-dragging': zoom.dragging.value,
          }"
        >
          <button
            v-if="navigableResults.length > 1"
            type="button"
            class="lightbox-nav lightbox-prev"
            :aria-label="t('gallery.prevAria')"
            @click="stepPreview(-1)"
          >
            ‹
          </button>

          <template v-if="compareMode === 'side-by-side' && hasCompareSource">
            <div class="compare-grid">
              <figure class="compare-pane">
                <span class="compare-tag">{{ t('result.tagOriginal') }}</span>
                <img :src="previewSourceUrl" :alt="t('result.originalAlt', { name: previewItem.name })" />
              </figure>
              <figure class="compare-pane">
                <span class="compare-tag compare-tag-result">{{ t('result.tagResult') }}</span>
                <img :src="dataUrl(previewItem)" :alt="previewItem.name" />
              </figure>
            </div>
          </template>
          <template v-else-if="compareMode === 'slider' && hasCompareSource">
            <div
              ref="sliderStageRef"
              class="compare-slider-stage"
              role="slider"
              :aria-label="t('result.sliderAria')"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-valuenow="Math.round(sliderPos)"
              tabindex="0"
              @pointerdown="onSliderPointerDown"
              @pointermove="onSliderPointerMove"
              @pointerup="onSliderPointerUp"
              @pointercancel="onSliderPointerUp"
            >
              <img class="slider-img-result" :src="dataUrl(previewItem)" :alt="previewItem.name" draggable="false" />
              <div class="slider-source-layer" :style="{ clipPath: `inset(0 ${100 - sliderPos}% 0 0)` }">
                <img class="slider-img-source" :src="previewSourceUrl" :alt="t('result.originalAlt', { name: previewItem.name })" draggable="false" />
              </div>
              <span class="compare-tag">{{ t('result.tagOriginal') }}</span>
              <span class="compare-tag compare-tag-result compare-tag-right">{{ t('result.tagResult') }}</span>
              <div class="slider-divider" :style="{ left: `${sliderPos}%` }" aria-hidden="true">
                <span class="slider-handle">⇄</span>
              </div>
            </div>
          </template>
          <template v-else>
            <div
              class="lightbox-single-wrap"
              @wheel="zoom.onWheel"
              @pointerdown="zoom.onPointerDown"
              @pointermove="zoom.onPointerMove"
              @pointerup="zoom.onPointerUp"
              @pointercancel="zoom.onPointerUp"
            >
              <span v-if="hasCompareSource && holdingOriginal" class="compare-tag">{{ t('result.tagOriginal') }}</span>
              <img
                ref="singleImgRef"
                class="lightbox-zoom-img"
                draggable="false"
                :style="zoom.imgStyle.value"
                :src="holdingOriginal && hasCompareSource ? previewSourceUrl : dataUrl(previewItem)"
                :alt="previewItem.name"
              />
            </div>
            <button
              v-if="zoom.isZoomed.value"
              type="button"
              class="lightbox-zoom-pill"
              :title="t('gallery.zoomResetTitle')"
              @click.stop="zoom.reset(true)"
            >
              {{ zoom.zoomPercent.value }}%
            </button>
          </template>

          <button
            v-if="navigableResults.length > 1"
            type="button"
            class="lightbox-nav lightbox-next"
            :aria-label="t('gallery.nextAria')"
            @click="stepPreview(1)"
          >
            ›
          </button>
        </div>

        <div v-if="previewParamTags.length" class="lightbox-params-bar">
          <span class="lightbox-prompt-label">{{ t('result.genParamsLabel') }}</span>
          <div class="lightbox-param-tags">
            <span v-for="(tag, idx) in previewParamTags" :key="`${idx}-${tag}`" class="lightbox-param-pill">{{ tag }}</span>
          </div>
        </div>

        <div v-if="previewPrompt" class="lightbox-prompt-bar">
          <span class="lightbox-prompt-label">{{ t('result.promptLabel') }}</span>
          <span class="lightbox-prompt-text" :title="previewPrompt">{{ previewPrompt }}</span>
          <button type="button" class="btn btn-small btn-secondary-soft lightbox-copy-btn" @click="copyPreviewPrompt">{{ t('result.copyPrompt') }}</button>
        </div>

        <div class="lightbox-footer">
          <span class="lightbox-hint">
            <template v-if="compareMode === 'single'">{{ t('gallery.hintZoom') }}</template>
            <template v-if="navigableResults.length > 1">{{ t('gallery.hintSwitch') }}</template>
            <template v-if="hasCompareSource">{{ t('result.hintCompareKey') }}</template>
            {{ t('result.hintActions') }}
          </span>
          <div class="lightbox-actions">
            <button
              type="button"
              class="btn btn-danger-soft"
              :disabled="processing || previewItem.retrying"
              @click="handleRemoveFromLightbox(previewItem)"
            >{{ t('common.remove') }}</button>
            <span class="lightbox-action-divider" aria-hidden="true"></span>
            <button type="button" class="btn btn-secondary" :disabled="copyingImage" @click="handleCopyImage(previewItem)">
              {{ copyingImage ? t('result.copyingImage') : t('result.copyImage') }}
            </button>
            <button
              v-if="canReusePreviewParams"
              type="button"
              class="btn btn-secondary"
              :disabled="processing"
              :title="t('result.reuseParamsTitle')"
              @click="handleReuseParamsFromLightbox(previewItem)"
            >{{ t('result.reuseParams') }}</button>
            <button type="button" class="btn btn-secondary" @click="handleUseAsInputFromLightbox(previewItem)">{{ t('result.sendBackEdit') }}</button>
            <button type="button" class="btn btn-primary" @click="handleDownloadOne(previewItem)">{{ t('result.downloadImage') }}</button>
            <button type="button" class="btn btn-secondary" @click="closePreview">{{ t('common.close') }}</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
