<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { promptDialog } from '../composables/useFeedback.js'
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
      ? `图${previewIndex.value + 1} / ${props.images.length}`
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
    title: `单图微调提示词 · ${img.name}`,
    message: '为这张图设置单独提示词（仅发此词，会替代左侧全局提示词，不会拼接；仅逐张批处理时生效）；留空则沿用左侧全局提示词。',
    placeholder: '留空使用全局提示词...',
    defaultValue: img.customPrompt || '',
    confirmText: '保存',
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
          已上传图片
          <span class="count-pill">{{ images.length }}</span>
        </h2>
        <div
          v-if="images.length >= 2"
          class="batch-mode-switch"
          role="group"
          aria-label="多图处理方式"
        >
          <button
            type="button"
            class="batch-mode-btn"
            :class="{ active: batchMode !== 'multi' }"
            :disabled="processing"
            title="每张图片分别发一次请求"
            @click="emit('update:batchMode', 'each')"
          >逐张批处理</button>
          <button
            type="button"
            class="batch-mode-btn"
            :class="{ active: batchMode === 'multi' }"
            :disabled="processing"
            title="将队列内全部图片合并为单次多图参考请求（如换装、风格迁移、融合）"
            @click="emit('update:batchMode', 'multi')"
          >多图参考</button>
        </div>
        <span v-if="images.length >= 2" class="gallery-sort-hint">
          {{ batchMode === 'multi' ? '按队列顺序合并发送，可拖拽排序' : '可拖拽排序' }}
        </span>
      </div>
      <button class="btn btn-clear" :disabled="processing" @click="emit('clear')">清空</button>
    </div>
    <div class="gallery-strip">
      <button
        v-if="canScrollLeft"
        type="button"
        class="gallery-arrow gallery-arrow-left"
        aria-label="向左滚动"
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
              <span v-if="batchMode === 'multi' && images.length >= 2" class="thumb-order-badge">图{{ idx + 1 }}</span>
              <span v-else-if="img.compressed" class="thumb-badge" :title="`${img.width} × ${img.height}`">已缩放</span>
              <span
                v-if="batchMode !== 'multi' && img.customPrompt"
                class="thumb-prompt-badge"
                :title="`单图提示词：${img.customPrompt}`"
              >自定词</span>
              <button
                v-if="batchMode !== 'multi' && img.maskBlob"
                type="button"
                class="thumb-mask-badge"
                :disabled="processing"
                title="点击编辑局部涂抹区域"
                @click.stop="openMaskEditor(img)"
              >局部</button>
              <button
                v-if="batchMode !== 'multi'"
                class="btn-card-mask"
                :class="{ active: Boolean(img.maskBlob) }"
                type="button"
                :disabled="processing"
                :title="img.maskBlob ? '编辑局部涂抹区域' : '局部涂抹重绘'"
                :aria-label="`涂抹 ${img.name}`"
                @click.stop="openMaskEditor(img)"
              >涂</button>
              <button
                v-if="batchMode !== 'multi'"
                class="btn-card-prompt"
                :class="{ active: Boolean(img.customPrompt) }"
                type="button"
                :title="img.customPrompt ? `单图提示词（仅发此词，替代左侧全局提示词）：${img.customPrompt}（点击修改）` : '为这张图设置单独提示词（仅发此词，替代左侧全局提示词）'"
                :aria-label="`设置 ${img.name} 独立提示词`"
                @click.stop="editCardPrompt(img)"
              >词</button>
              <button class="btn-remove" type="button" aria-label="移除图片" @click.stop="emit('remove', img.id)">&#x2715;</button>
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
        aria-label="向右滚动"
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
            <button type="button" class="btn btn-small btn-secondary-soft" aria-label="关闭预览" @click="closePreview">×</button>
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
              aria-label="上一张"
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
              title="点击还原为适应窗口"
              @click.stop="zoom.reset(true)"
            >
              {{ zoom.zoomPercent.value }}%
            </button>
            <button
              v-if="images.length > 1"
              type="button"
              class="lightbox-nav lightbox-next"
              aria-label="下一张"
              @click="stepPreview(1)"
            >›</button>
          </div>

          <div v-if="batchMode !== 'multi' && previewItem.customPrompt" class="lightbox-prompt-bar">
            <span class="lightbox-prompt-label">单图提示词</span>
            <span class="lightbox-prompt-text" :title="previewItem.customPrompt">{{ previewItem.customPrompt }}</span>
          </div>

          <div class="lightbox-footer">
            <span class="lightbox-hint">
              双击/滚轮缩放 ·
              <template v-if="images.length > 1">← / → 切换 · </template>
              Esc 关闭
            </span>
            <div class="lightbox-actions">
              <button
                v-if="batchMode !== 'multi'"
                type="button"
                class="btn btn-secondary"
                :disabled="processing"
                @click="openMaskEditor(previewItem)"
              >{{ previewItem.maskBlob ? '编辑涂抹' : '局部涂抹' }}</button>
              <button
                v-if="batchMode !== 'multi'"
                type="button"
                class="btn btn-secondary"
                @click="editCardPrompt(previewItem)"
              >{{ previewItem.customPrompt ? '修改单图词' : '设单图词' }}</button>
              <button
                type="button"
                class="btn btn-clear"
                :disabled="processing"
                @click="handleRemoveFromPreview(previewItem)"
              >移除</button>
              <button type="button" class="btn btn-secondary" @click="closePreview">关闭</button>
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
