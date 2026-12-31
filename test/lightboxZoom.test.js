import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MIN_ZOOM,
  MAX_ZOOM,
  DOUBLE_CLICK_ZOOM,
  clampZoom,
  clampPan,
  computeZoomAtPoint,
  useLightboxZoom,
} from '../src/composables/useLightboxZoom.js'

test('clampZoom bounds scale and snaps values near 1x back to 1', () => {
  assert.equal(clampZoom(0.5), MIN_ZOOM)
  assert.equal(clampZoom(1.01), MIN_ZOOM)
  assert.equal(clampZoom(2.2), DOUBLE_CLICK_ZOOM)
  assert.equal(clampZoom(9.5), MAX_ZOOM)
  assert.equal(clampZoom(Number.NaN), MIN_ZOOM)
})

test('clampPan resets to origin at 1x and constrains overflowed axes', () => {
  assert.deepEqual(clampPan(50, -40, 1, 800, 600, 800, 600), { x: 0, y: 0 })

  // Scaled image is 1600x1200 inside 800x600 viewport -> max pan is (400, 300)
  assert.deepEqual(clampPan(500, -450, 2, 800, 600, 800, 600), { x: 400, y: -300 })

  // Scaled width fits inside viewport (600 <= 800), height overflows (1200 > 600)
  assert.deepEqual(clampPan(120, 200, 2, 800, 600, 300, 600), { x: 0, y: 200 })
})

test('computeZoomAtPoint keeps the cursor anchor point stable and resets cleanly to 1x', () => {
  const centered = computeZoomAtPoint({
    currentScale: 1,
    targetScale: 2,
    currentX: 0,
    currentY: 0,
    cursorX: 400,
    cursorY: 300,
    centerX: 400,
    centerY: 300,
    viewportWidth: 800,
    viewportHeight: 600,
    contentWidth: 800,
    contentHeight: 600,
  })
  assert.deepEqual(centered, { scale: 2, x: 0, y: 0 })

  // Cursor at (500, 250) -> offset (+100, -50) from center. At 2x, pan shifts (-100, +50)
  const offCenter = computeZoomAtPoint({
    currentScale: 1,
    targetScale: 2,
    currentX: 0,
    currentY: 0,
    cursorX: 500,
    cursorY: 250,
    centerX: 400,
    centerY: 300,
    viewportWidth: 800,
    viewportHeight: 600,
    contentWidth: 800,
    contentHeight: 600,
  })
  assert.deepEqual(offCenter, { scale: 2, x: -100, y: 50 })

  const reset = computeZoomAtPoint({
    currentScale: 2,
    targetScale: 1.01,
    currentX: -100,
    currentY: 50,
    cursorX: 500,
    cursorY: 250,
    centerX: 400,
    centerY: 300,
    viewportWidth: 800,
    viewportHeight: 600,
    contentWidth: 800,
    contentHeight: 600,
  })
  assert.deepEqual(reset, { scale: 1, x: 0, y: 0 })
})

test('useLightboxZoom handles rapid consecutive double-taps without freezing', () => {
  let now = 1000
  const viewportRef = {
    value: {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    },
  }
  const imageRef = {
    value: { offsetWidth: 800, offsetHeight: 600 },
  }
  const zoom = useLightboxZoom(viewportRef, imageRef, { now: () => now })
  const tap = (dt, x = 400, y = 300) => {
    now += dt
    zoom.onPointerDown({ button: 0, pointerId: 1, clientX: x, clientY: y })
    zoom.onPointerUp({ pointerId: 1 })
  }

  // First double-tap zooms in
  tap(0)
  tap(120)
  assert.equal(zoom.scale.value, DOUBLE_CLICK_ZOOM)
  assert.equal(zoom.isZoomed.value, true)

  // Immediate next double-tap zooms back out (no browser dblclick cooldown freeze)
  tap(100)
  tap(120)
  assert.equal(zoom.scale.value, MIN_ZOOM)
  assert.equal(zoom.isZoomed.value, false)

  // Immediate third double-tap zooms back in
  tap(100)
  tap(120)
  assert.equal(zoom.scale.value, DOUBLE_CLICK_ZOOM)
})

test('useLightboxZoom ignores tiny pointer jitter below drag threshold', () => {
  let now = 1000
  const viewportRef = {
    value: {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    },
  }
  const imageRef = {
    value: { offsetWidth: 800, offsetHeight: 600 },
  }
  const zoom = useLightboxZoom(viewportRef, imageRef, { now: () => now })

  // Zoom in first
  zoom.onPointerDown({ button: 0, pointerId: 1, clientX: 400, clientY: 300 })
  zoom.onPointerUp({ pointerId: 1 })
  now += 100
  zoom.onPointerDown({ button: 0, pointerId: 1, clientX: 400, clientY: 300 })
  zoom.onPointerUp({ pointerId: 1 })
  assert.equal(zoom.isZoomed.value, true)

  // Press and jitter 2px (< 4px threshold) -> should NOT enter dragging state
  now += 400
  zoom.onPointerDown({ button: 0, pointerId: 2, clientX: 400, clientY: 300 })
  zoom.onPointerMove({ pointerId: 2, clientX: 402, clientY: 301 })
  assert.equal(zoom.dragging.value, false)
  assert.equal(zoom.panX.value, 0)
  assert.equal(zoom.panY.value, 0)

  // Move past threshold (>= 4px) -> enters dragging state and pans
  zoom.onPointerMove({ pointerId: 2, clientX: 420, clientY: 300 })
  assert.equal(zoom.dragging.value, true)
  assert.equal(zoom.panX.value, 20)
  zoom.onPointerUp({ pointerId: 2 })
  assert.equal(zoom.dragging.value, false)
})
