import { computed, ref } from 'vue'

export const MIN_ZOOM = 1
export const MAX_ZOOM = 4
export const DOUBLE_CLICK_ZOOM = 2.2
export const DOUBLE_TAP_DELAY_MS = 320
export const DOUBLE_TAP_DISTANCE_PX = 24
export const DRAG_THRESHOLD_PX = 4

export function clampZoom(scale, min = MIN_ZOOM, max = MAX_ZOOM) {
  const num = Number(scale)
  if (!Number.isFinite(num)) return min
  if (num <= min + 0.02) return min
  return Math.min(max, Math.max(min, num))
}

export function clampPan(x, y, scale, viewportWidth, viewportHeight, contentWidth, contentHeight) {
  if (!Number.isFinite(scale) || scale <= MIN_ZOOM + 0.001) {
    return { x: 0, y: 0 }
  }
  const safeVw = Math.max(0, Number(viewportWidth) || 0)
  const safeVh = Math.max(0, Number(viewportHeight) || 0)
  const safeCw = Math.max(0, Number(contentWidth) || 0)
  const safeCh = Math.max(0, Number(contentHeight) || 0)
  const maxX = Math.max(0, (safeCw * scale - safeVw) / 2)
  const maxY = Math.max(0, (safeCh * scale - safeVh) / 2)
  const rawX = Number(x) || 0
  const rawY = Number(y) || 0
  return {
    x: Math.min(maxX, Math.max(-maxX, rawX)),
    y: Math.min(maxY, Math.max(-maxY, rawY)),
  }
}

export function computeZoomAtPoint({
  currentScale = 1,
  targetScale = 1,
  currentX = 0,
  currentY = 0,
  cursorX = 0,
  cursorY = 0,
  centerX = 0,
  centerY = 0,
  viewportWidth = 0,
  viewportHeight = 0,
  contentWidth = 0,
  contentHeight = 0,
}) {
  const nextScale = clampZoom(targetScale)
  if (nextScale <= MIN_ZOOM + 0.001) {
    return { scale: MIN_ZOOM, x: 0, y: 0 }
  }
  const safeCurrentScale = Math.max(MIN_ZOOM, Number(currentScale) || MIN_ZOOM)
  const ratio = nextScale / safeCurrentScale
  const dx = (Number(cursorX) || 0) - (Number(centerX) || 0)
  const dy = (Number(cursorY) || 0) - (Number(centerY) || 0)
  const nextX = dx - (dx - (Number(currentX) || 0)) * ratio
  const nextY = dy - (dy - (Number(currentY) || 0)) * ratio
  const clamped = clampPan(nextX, nextY, nextScale, viewportWidth, viewportHeight, contentWidth, contentHeight)
  return {
    scale: nextScale,
    x: clamped.x,
    y: clamped.y,
  }
}

export function useLightboxZoom(viewportRef, imageRef, options = {}) {
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now()
  const scale = ref(MIN_ZOOM)
  const panX = ref(0)
  const panY = ref(0)
  const dragging = ref(false)
  const animate = ref(false)

  let pendingPointerId = null
  let dragPointerId = null
  let captured = false
  let dragStartX = 0
  let dragStartY = 0
  let dragOriginX = 0
  let dragOriginY = 0
  let lastTapTime = 0
  let lastTapX = 0
  let lastTapY = 0

  const isZoomed = computed(() => scale.value > MIN_ZOOM + 0.001)
  const zoomPercent = computed(() => Math.round(scale.value * 100))

  const imgStyle = computed(() => ({
    transform: `translate3d(${panX.value}px, ${panY.value}px, 0) scale(${scale.value})`,
    transition: (dragging.value || !animate.value)
      ? 'none'
      : 'transform 0.18s cubic-bezier(0.22, 1, 0.36, 1)',
  }))

  function measure() {
    const vp = viewportRef?.value
    const img = imageRef?.value
    const vpRect = vp?.getBoundingClientRect?.()
    const viewportWidth = vpRect?.width || 0
    const viewportHeight = vpRect?.height || 0
    const centerX = vpRect ? vpRect.left + viewportWidth / 2 : 0
    const centerY = vpRect ? vpRect.top + viewportHeight / 2 : 0
    const contentWidth = img?.offsetWidth || img?.clientWidth || viewportWidth
    const contentHeight = img?.offsetHeight || img?.clientHeight || viewportHeight
    return { viewportWidth, viewportHeight, centerX, centerY, contentWidth, contentHeight }
  }

  function reset(withAnimation = false) {
    dragging.value = false
    pendingPointerId = null
    dragPointerId = null
    captured = false
    lastTapTime = 0
    animate.value = Boolean(withAnimation)
    scale.value = MIN_ZOOM
    panX.value = 0
    panY.value = 0
  }

  function applyZoomAt(targetScale, clientX, clientY, withAnimation = false) {
    const dims = measure()
    const next = computeZoomAtPoint({
      currentScale: scale.value,
      targetScale,
      currentX: panX.value,
      currentY: panY.value,
      cursorX: clientX,
      cursorY: clientY,
      ...dims,
    })
    animate.value = Boolean(withAnimation)
    scale.value = next.scale
    panX.value = next.x
    panY.value = next.y
  }

  function onWheel(e) {
    e.preventDefault()
    const rawDelta = Number(e.deltaY) || 0
    if (rawDelta === 0) return
    const clampedDelta = Math.max(-180, Math.min(180, rawDelta))
    const factor = Math.exp(-clampedDelta * 0.0022)
    const targetScale = clampZoom(scale.value * factor)
    if (Math.abs(targetScale - scale.value) < 0.001) return
    applyZoomAt(targetScale, e.clientX, e.clientY, false)
  }

  function onPointerDown(e) {
    if (e.button !== 0) return
    const now = nowFn()
    const distFromLastTap = Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY)
    const isDoubleTap = lastTapTime > 0
      && now - lastTapTime <= DOUBLE_TAP_DELAY_MS
      && distFromLastTap <= DOUBLE_TAP_DISTANCE_PX

    if (isDoubleTap) {
      lastTapTime = 0
      pendingPointerId = null
      dragPointerId = null
      if (isZoomed.value) {
        reset(true)
      } else {
        applyZoomAt(DOUBLE_CLICK_ZOOM, e.clientX, e.clientY, true)
      }
      return
    }

    lastTapTime = now
    lastTapX = e.clientX
    lastTapY = e.clientY

    if (!isZoomed.value) return
    pendingPointerId = e.pointerId ?? 0
    dragStartX = e.clientX
    dragStartY = e.clientY
    dragOriginX = panX.value
    dragOriginY = panY.value
  }

  function onPointerMove(e) {
    const pid = e.pointerId ?? 0
    if (!dragging.value) {
      if (pendingPointerId === null || pid !== pendingPointerId) return
      const moveDist = Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY)
      if (moveDist < DRAG_THRESHOLD_PX) return
      dragging.value = true
      animate.value = false
      dragPointerId = pid
      pendingPointerId = null
      lastTapTime = 0
      if (typeof e.currentTarget?.setPointerCapture === 'function' && e.pointerId != null) {
        e.currentTarget.setPointerCapture(e.pointerId)
        captured = true
      }
    }

    if (dragPointerId !== null && pid !== dragPointerId) return
    const { viewportWidth, viewportHeight, contentWidth, contentHeight } = measure()
    const next = clampPan(
      dragOriginX + (e.clientX - dragStartX),
      dragOriginY + (e.clientY - dragStartY),
      scale.value,
      viewportWidth,
      viewportHeight,
      contentWidth,
      contentHeight
    )
    panX.value = next.x
    panY.value = next.y
  }

  function onPointerUp(e) {
    const pid = e?.pointerId ?? 0
    if (pendingPointerId !== null && pid === pendingPointerId) {
      pendingPointerId = null
    }
    if (!dragging.value) return
    if (dragPointerId !== null && pid !== dragPointerId) return
    dragging.value = false
    dragPointerId = null
    if (captured && e?.pointerId != null) {
      try {
        e.currentTarget?.releasePointerCapture?.(e.pointerId)
      } catch { /* ignore */ }
    }
    captured = false
  }

  return {
    scale,
    panX,
    panY,
    dragging,
    isZoomed,
    zoomPercent,
    imgStyle,
    reset,
    onWheel,
    onPointerDown,
    onPointerMove,
    onPointerUp,
  }
}
