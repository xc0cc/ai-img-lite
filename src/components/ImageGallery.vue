<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { promptDialog } from '../composables/useFeedback.js'
import { t } from '../i18n/index.js'
import { useHorizontalGallery } from '../composables/useHorizontalGallery.js'
import { useLightboxZoom } from '../composables/useLightboxZoom.js'
import { formatAspectRatio } from '../utils/image.js'
import MaskEditorModal from './MaskEditorModal.vue'

const CARD_DRAG_MIME = 'application/x-image-processor-card'

const props = defineProps({
  images: { type: Array, required: true },
  embedded: { type: Boolean, default: false },
  batchMode: { type: String, default: 'each' }, // 'each' | 'multi'
  processing: { type: Boolean, default: false },
  apiMode: { type: String, default: 'images' },
})
const emit = defineEmits(['remove', 'clear', 'reorder', 'update-prompt', 'update-mask', 'update:batchMode'])

const scrollRef = ref(null)
const dragFromIndex = ref(-1)
const dragOverIndex = ref(-1)
const previewId = ref(null)
const maskEditingImage = ref(null)
const lightboxBodyRef = ref(null)
const previewImgRef = ref(null)
const zoom = useLightboxZoom(lightboxBodyRef, previewImgRef)
const dimensionsMap = reactive({})

watch(previewId, () => {
  zoom.reset()
})
let suppressPreviewClick = false
let suppressClickTimer = null

const {
  canScrollLeft,
  canScrollRight,
  updateScrollState,
  onGalleryWheel,
  scrollByStep,
} = useHorizontalGallery(scrollRef, () => props.images.length)

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function onThumbLoad(img, event) {
  const el = event?.target
  if (!img?.id || !el?.naturalWidth || !el?.naturalHeight) return
  dimensionsMap[img.id] = { width: el.naturalWidth, height: el.naturalHeight }
}

const previewIndex = computed(() => {
  if (!previewId.value) return -1
  return props.images.findIndex(item => item.id === previewId.value)
})

const previewItem = computed(() =>
  previewIndex.value >= 0 ? props.images[previewIndex.value] : null
)

const previewSpecText = computed(() => {
  const item = previewItem.value
  if (!item) return ''
  const order = props.images.length >= 2
    ? (props.batchMode === 'multi'
      ? t('gallery.previewCounter', { index: previewIndex.value + 1, total: props.images.length })
      : `${previewIndex.value + 1} / ${props.images.length}`)
    : ''
  const d = dimensionsMap[item.id]
    || (item.width && item.height ? { width: item.width, height: item.height } : null)
  const ratio = d ? formatAspectRatio(d.width, d.height) : ''
  const dim = d ? (ratio ? `${d.width}×${d.height} (${ratio})` : `${d.width}×${d.height}`) : ''
  const size = typeof item.size === 'number' && item.size > 0 ? formatSize(item.size) : ''
  return [order, dim, size].filter(Boolean).join(' · ')
})

function openPreview(img) {
  if (suppressPreviewClick || !img) return
  previewId.value = img.id
}

function closePreview() {
  previewId.value = null
}

function stepPreview(delta) {
  const len = props.images.length
  if (len <= 1 || previewIndex.value < 0) return
  const nextIdx = (previewIndex.value + delta + len) % len
  previewId.value = props.images[nextIdx].id
}

function handleRemoveFromPreview(img) {
  if (!img || props.processing) return
  const len = props.images.length
  if (len <= 1) {
    closePreview()
  } else {
    const nextIdx = previewIndex.value < len - 1 ? previewIndex.value + 1 : previewIndex.value - 1
    previewId.value = props.images[nextIdx]?.id || null
  }
  emit('remove', img.id)
}

function onKeydown(e) {
  if (!previewItem.value || maskEditingImage.value) return
  const tag = e.target?.tagName?.toLowerCase()
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return
  if (e.key === 'Escape') {
    closePreview()
  } else if (e.key === 'ArrowLeft' && props.images.length > 1) {
    e.preventDefault()
    stepPreview(-1)
  } else if (e.key === 'ArrowRight' && props.images.length > 1) {
    e.preventDefault()
    stepPreview(1)
  }
}

watch(previewItem, (item) => {
  if (previewId.value && !item) previewId.value = null
  document.body.style.overflow = item ? 'hidden' : ''
})

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  if (suppressClickTimer) clearTimeout(suppressClickTimer)
  document.body.style.overflow = ''
})

function onCardDragStart(index, e) {
  if (props.processing || props.images.length < 2) {
    e.preventDefault()
    return
  }
  suppressPreviewClick = true
  dragFromIndex.value = index
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData(CARD_DRAG_MIME, String(index))
  }
}

function onCardDragOver(index, e) {
  if (dragFromIndex.value < 0) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  dragOverIndex.value = index
}

function onCardDrop(index, e) {
  if (dragFromIndex.value < 0) return
  e.preventDefault()
  e.stopPropagation()
  const from = dragFromIndex.value
  dragFromIndex.value = -1
  dragOverIndex.value = -1
  if (from >= 0 && from !== index) {
    emit('reorder', { fromIndex: from, toIndex: index })
  }
}

function onCardDragEnd() {
  dragFromIndex.value = -1
  dragOverIndex.value = -1
  if (suppressClickTimer) clearTimeout(suppressClickTimer)
  suppressClickTimer = setTimeout(() => {
    suppressPreviewClick = false
    suppressClickTimer = null
  }, 50)
}

async function editCardPrompt(img) {
  const next = await promptDialog({
    title: t('gallery.customPromptTitle', { name: img.name }),
    message: t('gallery.customPromptMessage'),
    placeholder: t('gallery.customPromptPlaceholder'),
    defaultValue: img.customPrompt || '',
    confirmText: t('common.save'),
  })
  if (next === null) return
  emit('update-prompt', { id: img.id, customPrompt: next.trim() })
}

function openMaskEditor(img) {
  if (!img || props.processing || props.batchMode === 'multi') return
  maskEditingImage.value = img
}

function handleSaveMask(payload) {
  emit('update-mask', payload)
  maskEditingImage.value = null
}
</script>

<template>
  <div v-if="images.length" :class="embedded ? 'gallery-embedded' : 'panel gallery-panel'">
    <div class="gallery-header">
      <div class="gallery-header-left">
        <h2>
          {{ t('gallery.title') }}
          <span class="count-pill">{{ images.length }}</span>
        </h2>
        <div
          v-if="images.length >= 2"
          class="batch-mode-switch"
          role="group"
          :aria-label="t('gallery.batchModeAria')"
        >
          <button
            type="button"
            class="batch-mode-btn"
            :class="{ active: batchMode !== 'multi' }"
            :disabled="processing"
            :title="t('gallery.singleBatchTitle')"
            @click="emit('update:batchMode', 'each')"
          >{{ t('gallery.singleBatchLabel') }}</button>
          <button
            type="button"
            class="batch-mode-btn"
            :class="{ active: batchMode === 'multi' }"
            :disabled="processing"
            :title="t('gallery.multiRefTitle')"
            @click="emit('update:batchMode', 'multi')"
          >{{ t('gallery.multiRefLabel') }}</button>
        </div>
        <span v-if="images.length >= 2" class="gallery-sort-hint">
          {{ batchMode === 'multi' ? t('gallery.multiRefHint') : t('gallery.singleBatchHint') }}
        </span>
      </div>
      <button class="btn btn-clear" :disabled="processing" @click="emit('clear')">{{ t('common.clear') }}</button>
    </div>
    <div class="gallery-strip">
      <button
        v-if="canScrollLeft"
        type="button"
        class="gallery-arrow gallery-arrow-left"
        :aria-label="t('gallery.scrollLeftAria')"
        @click="scrollByStep(-1)"
      >‹</button>
      <div
        ref="scrollRef"
        class="gallery-scroll"
        @wheel="onGalleryWheel"
        @scroll="updateScrollState"
      >
        <div class="gallery">
          <div
            v-for="(img, idx) in images"
            :key="img.id"
            class="gallery-item"
            :class="{
              'is-dragging': dragFromIndex === idx,
              'is-drag-over': dragOverIndex === idx && dragFromIndex !== idx,
              'is-draggable': images.length >= 2 && !processing,
            }"
            :draggable="images.length >= 2 && !processing"
            @dragstart="onCardDragStart(idx, $event)"
            @dragover="onCardDragOver(idx, $event)"
            @drop="onCardDrop(idx, $event)"
            @dragend="onCardDragEnd"
          >
            <div class="gallery-thumb-wrap clickable" @click="openPreview(img)">
              <img :src="img.previewUrl || img.dataUrl" :alt="img.name" draggable="false" @load="onThumbLoad(img, $event)" />
              <span v-if="batchMode === 'multi' && images.length >= 2" class="thumb-order-badge">{{ t('gallery.orderBadge', { index: idx + 1 }) }}</span>
              <span v-else-if="img.compressed" class="thumb-badge" :title="`${img.width} × ${img.height}`">{{ t('gallery.resizedBadge') }}</span>
              <span
                v-if="batchMode !== 'multi' && img.customPrompt"
                class="thumb-prompt-badge"
                :title="t('gallery.customPromptBadgeTitle', { prompt: img.customPrompt })"
              >{{ t('gallery.customPromptBadge') }}</span>
              <button
                v-if="batchMode !== 'multi' && img.maskBlob"
                type="button"
                class="thumb-mask-badge"
                :disabled="processing"
                :title="t('gallery.maskBadgeTitle')"
                @click.stop="openMaskEditor(img)"
              >{{ t('gallery.maskBadge') }}</button>
              <button
                v-if="batchMode !== 'multi'"
                class="btn-card-mask"
                :class="{ active: Boolean(img.maskBlob) }"
                type="button"
                :disabled="processing"
                :title="img.maskBlob ? t('gallery.maskBtnEditTitle') : t('gallery.maskBtnAddTitle')"
                :aria-label="t('gallery.maskBtnAria', { name: img.name })"
                @click.stop="openMaskEditor(img)"
              >{{ t('gallery.maskBtnChar') }}</button>
              <button
                v-if="batchMode !== 'multi'"
                class="btn-card-prompt"
                :class="{ active: Boolean(img.customPrompt) }"
                type="button"
                :title="img.customPrompt ? t('gallery.promptBtnEditTitle', { prompt: img.customPrompt }) : t('gallery.promptBtnAddTitle')"
                :aria-label="t('gallery.promptBtnAria', { name: img.name })"
                @click.stop="editCardPrompt(img)"
              >{{ t('gallery.promptBtnChar') }}</button>
              <button class="btn-remove" type="button" :aria-label="t('gallery.removeAria')" @click.stop="emit('remove', img.id)">&#x2715;</button>
            </div>
            <div class="gallery-info">
              <span class="gallery-name" :title="img.name">{{ img.name }}</span>
              <span class="gallery-size">{{ formatSize(img.size) }}</span>
            </div>
          </div>
        </div>
      </div>
      <button
        v-if="canScrollRight"
        type="button"
        class="gallery-arrow gallery-arrow-right"
        :aria-label="t('gallery.scrollRightAria')"
        @click="scrollByStep(1)"
      >›</button>
    </div>

    <Teleport to="body">
      <div v-if="previewItem" class="lightbox-overlay" @click.self="closePreview">
        <div class="lightbox-dialog" role="dialog" aria-modal="true" :aria-label="previewItem.name">
          <div class="lightbox-topbar">
            <div class="lightbox-meta">
              <span class="lightbox-title" :title="previewItem.name">{{ previewItem.name }}</span>
              <span v-if="previewSpecText" class="lightbox-spec-pill">{{ previewSpecText }}</span>
            </div>
            <button type="button" class="btn btn-small btn-secondary-soft" :aria-label="t('gallery.closePreviewAria')" @click="closePreview">×</button>
          </div>

          <div
            ref="lightboxBodyRef"
            class="lightbox-body is-zoom-stage"
            :class="{
              'is-zoomed': zoom.isZoomed.value,
              'is-dragging': zoom.dragging.value,
            }"
          >
            <button
              v-if="images.length > 1"
              type="button"
              class="lightbox-nav lightbox-prev"
              :aria-label="t('gallery.prevAria')"
              @click="stepPreview(-1)"
            >‹</button>
            <div
              class="lightbox-single-wrap"
              @wheel="zoom.onWheel"
              @pointerdown="zoom.onPointerDown"
              @pointermove="zoom.onPointerMove"
              @pointerup="zoom.onPointerUp"
              @pointercancel="zoom.onPointerUp"
            >
              <img
                ref="previewImgRef"
                class="lightbox-img lightbox-zoom-img"
                draggable="false"
                :style="zoom.imgStyle.value"
                :src="previewItem.previewUrl || previewItem.dataUrl"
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
            <button
              v-if="images.length > 1"
              type="button"
              class="lightbox-nav lightbox-next"
              :aria-label="t('gallery.nextAria')"
              @click="stepPreview(1)"
            >›</button>
          </div>

          <div v-if="batchMode !== 'multi' && previewItem.customPrompt" class="lightbox-prompt-bar">
            <span class="lightbox-prompt-label">{{ t('gallery.promptLabel') }}</span>
            <span class="lightbox-prompt-text" :title="previewItem.customPrompt">{{ previewItem.customPrompt }}</span>
          </div>

          <div class="lightbox-footer">
            <span class="lightbox-hint">
              {{ t('gallery.hintZoom') }}
              <template v-if="images.length > 1">{{ t('gallery.hintSwitch') }}</template>
              {{ t('gallery.hintClose') }}
            </span>
            <div class="lightbox-actions">
              <button
                v-if="batchMode !== 'multi'"
                type="button"
                class="btn btn-secondary"
                :disabled="processing"
                @click="openMaskEditor(previewItem)"
              >{{ previewItem.maskBlob ? t('gallery.editMask') : t('gallery.addMask') }}</button>
              <button
                v-if="batchMode !== 'multi'"
                type="button"
                class="btn btn-secondary"
                @click="editCardPrompt(previewItem)"
              >{{ previewItem.customPrompt ? t('gallery.editCustomPrompt') : t('gallery.addCustomPrompt') }}</button>
              <button
                type="button"
                class="btn btn-clear"
                :disabled="processing"
                @click="handleRemoveFromPreview(previewItem)"
              >{{ t('common.remove') }}</button>
              <button type="button" class="btn btn-secondary" @click="closePreview">{{ t('common.close') }}</button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <MaskEditorModal
      v-if="maskEditingImage"
      :image="maskEditingImage"
      :api-mode="apiMode"
      @close="maskEditingImage = null"
      @save="handleSaveMask"
    />
  </div>
</template>
