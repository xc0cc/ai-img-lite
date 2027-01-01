<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { notify } from '../composables/useFeedback.js'
import { exportMaskPngFromPaintCanvas, loadMaskBlobToPaintCanvas } from '../utils/mask.js'
import { t } from '../i18n/index.js'

const MAX_HISTORY_STEPS = 20
const MIN_SCALE = 1
const MAX_SCALE = 6

const props = defineProps({
  image: { type: Object, required: true },
  apiMode: { type: String, default: 'images' },
})
const emit = defineEmits(['close', 'save'])

const stageRef = ref(null)
const canvasRef = ref(null)
const imgRef = ref(null)
const tool = ref('brush') // 'brush' | 'lasso' | 'rect' | 'eraser'
const brushSize = ref(32) // 屏幕视觉像素直径（CSS px）
const promptText = ref(props.image?.customPrompt || '')
const keepOriginalRatio = ref(props.image?.maskKeepRatio !== false)
const saving = ref(false)
const canUndo = ref(false)
const imageReady = ref(false)
const canvasSize = ref({ w: 0, h: 0 })
const lassoPoints = ref([])
const rectDraft = ref(null)

const isBrushTool = computed(() => tool.value === 'brush' || tool.value === 'eraser')
const isShapeTool = computed(() => tool.value === 'lasso' || tool.value === 'rect')
const lassoPointsAttr = computed(() =>
  lassoPoints.value.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
)

const scale = ref(1)
const panX = ref(0)
const panY = ref(0)
const spacePressed = ref(false)
const isPanning = ref(false)
const cursor = ref({ visible: false, x: 0, y: 0 })

let isDrawing = false
let lastPoint = null
let rectStart = null
let panStart = null
const historyStack = []

const modeTip = computed(() =>
  props.apiMode === 'chat'
    ? t('mask.chatHint')
    : t('mask.imagesHint')
)

const imageSrc = computed(() => props.image?.previewUrl || props.image?.dataUrl || '')
const zoomPercent = computed(() => Math.round(scale.value * 100))
const wrapStyle = computed(() => ({
  transform: `translate3d(${panX.value}px, ${panY.value}px, 0) scale(${scale.value})`,
  transformOrigin: 'center center',
}))

function getCanvasScale() {
  const canvas = canvasRef.value
  if (!canvas) return { sx: 1, sy: 1 }
  const rect = canvas.getBoundingClientRect()
  if (!rect.width || !rect.height) return { sx: 1, sy: 1 }
  return {
    sx: canvas.width / rect.width,
    sy: canvas.height / rect.height,
  }
}

function getEffectiveStrokeWidth() {
  const { sx } = getCanvasScale()
  return Math.max(1, brushSize.value * sx)
}

function getCanvasPoint(event) {
  const canvas = canvasRef.value
  const rect = canvas.getBoundingClientRect()
  const { sx, sy } = getCanvasScale()
  return {
    x: (event.clientX - rect.left) * sx,
    y: (event.clientY - rect.top) * sy,
  }
}

function updateCursor(event) {
  const stage = stageRef.value
  if (!stage) return
  const rect = stage.getBoundingClientRect()
  cursor.value = {
    visible: isBrushTool.value && !spacePressed.value && !isPanning.value,
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  }
}

function resetShapeDraft() {
  lassoPoints.value = []
  rectDraft.value = null
  rectStart = null
}

function resetView() {
  scale.value = 1
  panX.value = 0
  panY.value = 0
}

function onStageWheel(event) {
  if (!imageReady.value) return
  const stage = stageRef.value
  if (!stage) return
  const rect = stage.getBoundingClientRect()
  const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15
  const prevScale = scale.value
  const rawNext = prevScale * factor
  const nextScale = rawNext <= 1.02 ? MIN_SCALE : Math.min(MAX_SCALE, Math.max(MIN_SCALE, rawNext))
  if (nextScale === MIN_SCALE) {
    resetView()
    return
  }
  if (nextScale === prevScale) return

  // 围绕鼠标指针位置平滑缩放
  const cx = rect.left + rect.width / 2
  const cy = rect.top + rect.height / 2
  const relX = event.clientX - cx
  const relY = event.clientY - cy
  const ratio = nextScale / prevScale
  panX.value = relX - (relX - panX.value) * ratio
  panY.value = relY - (relY - panY.value) * ratio
  scale.value = nextScale
  updateCursor(event)
}

function pushHistory() {
  const canvas = canvasRef.value
  if (!canvas || !canvas.width || !canvas.height) return
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return
  try {
    const snap = ctx.getImageData(0, 0, canvas.width, canvas.height)
    historyStack.push(snap)
    if (historyStack.length > MAX_HISTORY_STEPS) historyStack.shift()
    canUndo.value = historyStack.length > 1
  } catch { /* ignore */ }
}

function applyStrokeStyle(ctx, strokeWidth) {
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = strokeWidth
  if (tool.value === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out'
    ctx.strokeStyle = 'rgba(0,0,0,1)'
    ctx.fillStyle = 'rgba(0,0,0,1)'
  } else {
    ctx.globalCompositeOperation = 'source-over'
    ctx.strokeStyle = '#ef4444'
    ctx.fillStyle = '#ef4444'
  }
}

function drawDot(x, y) {
  const canvas = canvasRef.value
  const ctx = canvas?.getContext('2d')
  if (!ctx) return
  const strokeWidth = getEffectiveStrokeWidth()
  ctx.save()
  applyStrokeStyle(ctx, strokeWidth)
  ctx.beginPath()
  ctx.arc(x, y, strokeWidth / 2, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawLine(from, to) {
  const canvas = canvasRef.value
  const ctx = canvas?.getContext('2d')
  if (!ctx) return
  const strokeWidth = getEffectiveStrokeWidth()
  ctx.save()
  applyStrokeStyle(ctx, strokeWidth)
  ctx.beginPath()
  ctx.moveTo(from.x, from.y)
  ctx.lineTo(to.x, to.y)
  ctx.stroke()
  ctx.restore()
}

async function initCanvas() {
  const img = imgRef.value
  const canvas = canvasRef.value
  if (!img || !canvas) return
  const w = img.naturalWidth || img.width
  const h = img.naturalHeight || img.height
  if (!w || !h) return
  canvas.width = w
  canvas.height = h
  canvasSize.value = { w, h }
  resetShapeDraft()
  const ctx = canvas.getContext('2d')
  ctx?.clearRect(0, 0, w, h)
  historyStack.length = 0
  resetView()
  if (props.image?.maskBlob) {
    try {
      await loadMaskBlobToPaintCanvas(props.image.maskBlob, canvas)
    } catch {
      notify.warning(t('mask.restoreFailed'))
    }
  }
  pushHistory()
  imageReady.value = true
}

function onStagePointerDown(event) {
  if (!imageReady.value) return
  const isMiddleButton = event.button === 1
  const isSpacePan = event.button === 0 && spacePressed.value
  if (!isMiddleButton && !isSpacePan) return
  event.preventDefault()
  isPanning.value = true
  cursor.value.visible = false
  panStart = {
    x: event.clientX,
    y: event.clientY,
    panX: panX.value,
    panY: panY.value,
  }
  stageRef.value?.setPointerCapture?.(event.pointerId)
}

function onStagePointerMove(event) {
  if (!imageReady.value) return
  if (isPanning.value && panStart) {
    event.preventDefault()
    panX.value = panStart.panX + (event.clientX - panStart.x)
    panY.value = panStart.panY + (event.clientY - panStart.y)
    return
  }
  if (event.target === canvasRef.value) {
    updateCursor(event)
  } else if (!isDrawing) {
    cursor.value.visible = false
  }
}

function onStagePointerUp(event) {
  if (isPanning.value) {
    isPanning.value = false
    panStart = null
    stageRef.value?.releasePointerCapture?.(event.pointerId)
    if (event.target === canvasRef.value) updateCursor(event)
  }
}

function onStagePointerLeave() {
  cursor.value.visible = false
  if (isPanning.value) {
    isPanning.value = false
    panStart = null
  }
}

function onCanvasPointerDown(event) {
  if (!imageReady.value) return
  if (event.button === 1 || (event.button === 0 && spacePressed.value)) return
  if (event.button !== 0) return
  const canvas = canvasRef.value
  if (!canvas) return
  event.preventDefault()
  event.stopPropagation()
  canvas.setPointerCapture?.(event.pointerId)
  isDrawing = true
  const pt = getCanvasPoint(event)
  if (tool.value === 'lasso') {
    lassoPoints.value = [pt]
    rectDraft.value = null
    rectStart = null
    cursor.value.visible = false
  } else if (tool.value === 'rect') {
    rectStart = pt
    rectDraft.value = { x: pt.x, y: pt.y, w: 0, h: 0 }
    lassoPoints.value = []
    cursor.value.visible = false
  } else {
    lastPoint = pt
    drawDot(pt.x, pt.y)
    updateCursor(event)
  }
}

function onCanvasPointerMove(event) {
  if (!imageReady.value) return
  if (isPanning.value) return
  updateCursor(event)
  if (!isDrawing) return
  event.preventDefault()
  event.stopPropagation()
  const pt = getCanvasPoint(event)
  if (tool.value === 'lasso') {
    const prev = lassoPoints.value[lassoPoints.value.length - 1]
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 1) {
      lassoPoints.value = [...lassoPoints.value, pt]
    }
  } else if (tool.value === 'rect' && rectStart) {
    rectDraft.value = {
      x: Math.min(rectStart.x, pt.x),
      y: Math.min(rectStart.y, pt.y),
      w: Math.abs(pt.x - rectStart.x),
      h: Math.abs(pt.y - rectStart.y),
    }
  } else if (lastPoint) {
    drawLine(lastPoint, pt)
    lastPoint = pt
  }
}

function onCanvasPointerUp(event) {
  if (!isDrawing) return
  isDrawing = false
  const canvas = canvasRef.value
  const ctx = canvas?.getContext('2d')
  let committed = true
  if (tool.value === 'lasso') {
    if (ctx && lassoPoints.value.length >= 3) {
      ctx.save()
      ctx.globalCompositeOperation = 'source-over'
      ctx.fillStyle = '#ef4444'
      ctx.beginPath()
      ctx.moveTo(lassoPoints.value[0].x, lassoPoints.value[0].y)
      for (let i = 1; i < lassoPoints.value.length; i++) {
        ctx.lineTo(lassoPoints.value[i].x, lassoPoints.value[i].y)
      }
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    } else {
      committed = false
    }
    resetShapeDraft()
  } else if (tool.value === 'rect') {
    if (ctx && rectDraft.value && rectDraft.value.w >= 2 && rectDraft.value.h >= 2) {
      ctx.save()
      ctx.globalCompositeOperation = 'source-over'
      ctx.fillStyle = '#ef4444'
      ctx.fillRect(rectDraft.value.x, rectDraft.value.y, rectDraft.value.w, rectDraft.value.h)
      ctx.restore()
    } else {
      committed = false
    }
    resetShapeDraft()
  } else {
    lastPoint = null
  }
  canvas?.releasePointerCapture?.(event.pointerId)
  if (committed) pushHistory()
}

function invertMask() {
  const canvas = canvasRef.value
  const ctx = canvas?.getContext('2d', { willReadFrequently: true })
  if (!canvas || !ctx || !canvas.width || !canvas.height) return
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const data = imgData.data
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 10) {
      data[i] = 0
      data[i + 1] = 0
      data[i + 2] = 0
      data[i + 3] = 0
    } else {
      data[i] = 239
      data[i + 1] = 68
      data[i + 2] = 68
      data[i + 3] = 255
    }
  }
  ctx.putImageData(imgData, 0, 0)
  pushHistory()
}

function undo() {
  if (historyStack.length <= 1) return
  const canvas = canvasRef.value
  const ctx = canvas?.getContext('2d')
  if (!ctx) return
  historyStack.pop()
  const prev = historyStack[historyStack.length - 1]
  if (prev) ctx.putImageData(prev, 0, 0)
  canUndo.value = historyStack.length > 1
}

function clearMask() {
  const canvas = canvasRef.value
  const ctx = canvas?.getContext('2d')
  if (!canvas || !ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  pushHistory()
}

async function handleSave() {
  if (saving.value || !canvasRef.value) return
  saving.value = true
  try {
    const { blob, hasMask } = await exportMaskPngFromPaintCanvas(canvasRef.value)
    emit('save', {
      id: props.image.id,
      maskBlob: hasMask ? blob : null,
      customPrompt: promptText.value.trim(),
      maskKeepRatio: keepOriginalRatio.value,
    })
  } catch (e) {
    notify.error(t('mask.saveFailed', { error: e?.message || t('common.unknownError') }))
  } finally {
    saving.value = false
  }
}

function onKeydown(e) {
  const tag = e.target?.tagName?.toLowerCase()
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return
  if (e.code === 'Space') {
    e.preventDefault()
    e.stopPropagation()
    if (!spacePressed.value) {
      spacePressed.value = true
      cursor.value.visible = false
    }
  } else if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    emit('close')
  } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault()
    e.stopPropagation()
    undo()
  } else if (e.key === '[') {
    brushSize.value = Math.max(6, brushSize.value - 4)
  } else if (e.key === ']') {
    brushSize.value = Math.min(120, brushSize.value + 4)
  }
}

function onKeyup(e) {
  if (e.code === 'Space') {
    spacePressed.value = false
    isPanning.value = false
    panStart = null
  }
}

function onWindowBlur() {
  spacePressed.value = false
  isPanning.value = false
  panStart = null
  isDrawing = false
  lastPoint = null
  resetShapeDraft()
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true)
  window.addEventListener('keyup', onKeyup, true)
  window.addEventListener('blur', onWindowBlur)
  if (imgRef.value?.complete && imgRef.value.naturalWidth > 0) {
    initCanvas()
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('keyup', onKeyup, true)
  window.removeEventListener('blur', onWindowBlur)
})
</script>

<template>
  <Teleport to="body">
    <div class="modal-overlay mask-modal-overlay" @click.self="emit('close')">
      <div class="mask-modal-dialog" role="dialog" aria-modal="true" :aria-label="t('mask.dialogAria', { name: image.name })">
        <div class="mask-modal-header">
          <div class="mask-modal-title-group">
            <h3 class="mask-modal-title">{{ t('mask.title', { name: image.name }) }}</h3>
            <p class="mask-modal-tip">{{ modeTip }}</p>
          </div>
          <button type="button" class="mask-modal-close" :aria-label="t('mask.closeAria')" @click="emit('close')">×</button>
        </div>

        <div
          ref="stageRef"
          class="mask-modal-stage"
          :class="{ 'is-space-pan': spacePressed, 'is-panning': isPanning }"
          @wheel.prevent="onStageWheel"
          @pointerdown="onStagePointerDown"
          @pointermove="onStagePointerMove"
          @pointerup="onStagePointerUp"
          @pointercancel="onStagePointerUp"
          @pointerleave="onStagePointerLeave"
        >
          <div class="mask-canvas-wrap" :style="wrapStyle">
            <img
              ref="imgRef"
              :src="imageSrc"
              :alt="image.name"
              class="mask-base-img"
              draggable="false"
              @load="initCanvas"
            />
            <canvas
              ref="canvasRef"
              class="mask-paint-canvas"
              :class="{
                'is-pan-cursor': spacePressed || isPanning,
                'is-shape-cursor': isShapeTool && !spacePressed && !isPanning,
              }"
              @pointerdown="onCanvasPointerDown"
              @pointermove="onCanvasPointerMove"
              @pointerup="onCanvasPointerUp"
              @pointercancel="onCanvasPointerUp"
            />
            <svg
              v-if="canvasSize.w && canvasSize.h && (lassoPoints.length || rectDraft)"
              class="mask-preview-svg"
              :viewBox="`0 0 ${canvasSize.w} ${canvasSize.h}`"
              preserveAspectRatio="none"
            >
              <polygon
                v-if="lassoPoints.length >= 2"
                :points="lassoPointsAttr"
                fill="rgba(239, 68, 68, 0.28)"
                stroke="#ef4444"
                stroke-width="2"
                stroke-dasharray="6 4"
                vector-effect="non-scaling-stroke"
              />
              <rect
                v-if="rectDraft && (rectDraft.w > 0 || rectDraft.h > 0)"
                :x="rectDraft.x"
                :y="rectDraft.y"
                :width="rectDraft.w"
                :height="rectDraft.h"
                fill="rgba(239, 68, 68, 0.28)"
                stroke="#ef4444"
                stroke-width="2"
                stroke-dasharray="6 4"
                vector-effect="non-scaling-stroke"
              />
            </svg>
          </div>
          <div
            v-if="cursor.visible && isBrushTool && imageReady && !spacePressed && !isPanning"
            class="mask-brush-cursor"
            :class="{ 'is-eraser': tool === 'eraser' }"
            :style="{
              left: `${cursor.x}px`,
              top: `${cursor.y}px`,
              width: `${brushSize}px`,
              height: `${brushSize}px`,
            }"
          />
        </div>

        <div class="mask-prompt-row">
          <input
            v-model="promptText"
            type="text"
            class="mask-prompt-input"
            :placeholder="t('mask.promptPlaceholder')"
            :aria-label="t('mask.promptAria')"
          />
          <label
            class="mask-ratio-toggle"
            :title="t('mask.keepRatioTitle')"
          >
            <input v-model="keepOriginalRatio" type="checkbox" />
            <span>{{ t('mask.keepRatioLabel') }}</span>
          </label>
        </div>

        <div class="mask-modal-footer">
          <div class="mask-tools">
            <div class="mask-tool-switch" role="group" :aria-label="t('mask.toolGroupAria')">
              <button
                type="button"
                class="mask-tool-btn"
                :class="{ active: tool === 'brush' }"
                @click="tool = 'brush'"
              >{{ t('mask.toolBrush') }}</button>
              <button
                type="button"
                class="mask-tool-btn"
                :class="{ active: tool === 'lasso' }"
                :title="t('mask.toolLassoTitle')"
                @click="tool = 'lasso'"
              >{{ t('mask.toolLasso') }}</button>
              <button
                type="button"
                class="mask-tool-btn"
                :class="{ active: tool === 'rect' }"
                :title="t('mask.toolRectTitle')"
                @click="tool = 'rect'"
              >{{ t('mask.toolRect') }}</button>
              <button
                type="button"
                class="mask-tool-btn"
                :class="{ active: tool === 'eraser' }"
                @click="tool = 'eraser'"
              >{{ t('mask.toolEraser') }}</button>
            </div>
            <label class="mask-size-control" :class="{ 'is-disabled': !isBrushTool }">
              <span>{{ t('mask.brushSize', { size: brushSize }) }}</span>
              <input v-model.number="brushSize" type="range" min="6" max="120" step="2" :disabled="!isBrushTool" />
            </label>
            <button
              type="button"
              class="btn btn-secondary btn-sm mask-zoom-btn"
              :disabled="scale <= 1"
              :title="scale > 1 ? t('mask.zoomResetTitle') : t('mask.zoomHintTitle')"
              @click="resetView"
            >{{ zoomPercent }}%</button>
            <button
              type="button"
              class="btn btn-secondary btn-sm"
              :title="t('mask.invertTitle')"
              @click="invertMask"
            >{{ t('mask.invert') }}</button>
            <button type="button" class="btn btn-secondary btn-sm" :disabled="!canUndo" @click="undo">{{ t('mask.undo') }}</button>
            <button type="button" class="btn btn-clear btn-sm" @click="clearMask">{{ t('common.clear') }}</button>
          </div>
          <div class="mask-actions">
            <button type="button" class="btn btn-secondary" @click="emit('close')">{{ t('common.cancel') }}</button>
            <button type="button" class="btn btn-primary" :disabled="saving || !imageReady" @click="handleSave">
              {{ saving ? t('mask.saving') : t('mask.saveBtn') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.mask-modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 1400;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(9, 11, 16, 0.76);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}

.mask-modal-dialog {
  display: flex;
  flex-direction: column;
  width: min(980px, 100%);
  max-height: min(88vh, 820px);
  background: var(--bg-surface, #ffffff);
  color: var(--text-primary, #18181b);
  border: 1px solid var(--border-subtle, rgba(0, 0, 0, 0.1));
  border-radius: 16px;
  box-shadow: var(--shadow-modal, 0 24px 64px rgba(0, 0, 0, 0.35));
  overflow: hidden;
}

.mask-modal-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--border-subtle, rgba(0, 0, 0, 0.08));
}

.mask-modal-close {
  flex-shrink: 0;
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border-radius: 8px;
  border: 1px solid var(--border-subtle, rgba(0, 0, 0, 0.1));
  background: transparent;
  color: var(--text-muted, #71717a);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

.mask-modal-close:hover {
  background: var(--bg-canvas, rgba(0, 0, 0, 0.06));
  color: var(--text-primary, #18181b);
}

.mask-modal-title-group {
  min-width: 0;
}

.mask-modal-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mask-modal-tip {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--text-muted, #71717a);
}

.mask-modal-stage {
  position: relative;
  flex: 1;
  min-height: 280px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: var(--bg-canvas, rgba(0, 0, 0, 0.04));
  overflow: hidden;
  user-select: none;
  touch-action: none;
}

.mask-modal-stage.is-space-pan {
  cursor: grab;
}

.mask-modal-stage.is-panning {
  cursor: grabbing;
}

.mask-canvas-wrap {
  position: relative;
  display: inline-block;
  max-width: 100%;
  max-height: 100%;
  line-height: 0;
  user-select: none;
  border-radius: 8px;
  overflow: hidden;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.18);
  will-change: transform;
}

.mask-base-img {
  display: block;
  max-width: min(900px, 84vw);
  max-height: min(62vh, 580px);
  width: auto;
  height: auto;
  pointer-events: none;
}

.mask-paint-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0.48;
  cursor: none;
  touch-action: none;
}

.mask-paint-canvas.is-pan-cursor {
  cursor: inherit;
}

.mask-paint-canvas.is-shape-cursor {
  cursor: crosshair;
}

.mask-preview-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 2;
}

.mask-size-control.is-disabled {
  opacity: 0.45;
}

.mask-brush-cursor {
  position: absolute;
  pointer-events: none;
  border-radius: 50%;
  border: 1.5px solid #ef4444;
  background: rgba(239, 68, 68, 0.18);
  transform: translate(-50%, -50%);
  z-index: 5;
}

.mask-brush-cursor.is-eraser {
  border-color: #ffffff;
  background: rgba(255, 255, 255, 0.25);
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5);
}

.mask-prompt-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 18px 0;
  flex-wrap: wrap;
}

.mask-prompt-input {
  flex: 1;
  min-width: 220px;
  padding: 7px 11px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle, rgba(0, 0, 0, 0.14));
  background: var(--bg-canvas, rgba(0, 0, 0, 0.04));
  color: var(--text-primary, #18181b);
  font-size: 13px;
  outline: none;
  transition: border-color 0.15s ease;
}

.mask-prompt-input:focus {
  border-color: var(--accent, #6366f1);
}

.mask-ratio-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-primary, #18181b);
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
}

.mask-modal-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 12px 18px;
  border-top: 1px solid var(--border-subtle, rgba(0, 0, 0, 0.08));
}

.mask-tools,
.mask-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.mask-tool-switch {
  display: inline-flex;
  padding: 2px;
  border-radius: 8px;
  background: var(--bg-canvas, rgba(0, 0, 0, 0.06));
}

.mask-tool-btn {
  padding: 5px 12px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted, #52525b);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.mask-tool-btn.active {
  background: var(--bg-surface, #ffffff);
  color: var(--text-primary, #18181b);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
}

.mask-size-control {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-muted, #52525b);
}

.mask-size-control input[type='range'] {
  width: 108px;
}

.mask-zoom-btn {
  min-width: 54px;
  font-variant-numeric: tabular-nums;
}

.btn-sm {
  padding: 5px 10px;
  font-size: 12px;
}
</style>
