import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handleHorizontalWheel } from '../src/utils/horizontalWheel.js'

function createEvent({ scrollWidth, clientWidth, scrollLeft = 0, deltaX = 0, deltaY = 0, deltaMode = 0 }) {
  const el = { scrollWidth, clientWidth, scrollLeft }
  let prevented = false
  const event = {
    currentTarget: el,
    deltaX,
    deltaY,
    deltaMode,
    preventDefault() {
      prevented = true
    },
  }
  return {
    el,
    event,
    isPrevented: () => prevented,
  }
}

test('does not intercept when content fits in one row', () => {
  const { el, event, isPrevented } = createEvent({
    scrollWidth: 600,
    clientWidth: 600,
    scrollLeft: 0,
    deltaY: 120,
  })
  handleHorizontalWheel(event)
  assert.equal(isPrevented(), false)
  assert.equal(el.scrollLeft, 0)
})

test('converts vertical wheel into horizontal scroll including line deltaMode', () => {
  const pixel = createEvent({
    scrollWidth: 1200,
    clientWidth: 600,
    scrollLeft: 100,
    deltaY: 80,
  })
  handleHorizontalWheel(pixel.event)
  assert.equal(pixel.isPrevented(), true)
  assert.equal(pixel.el.scrollLeft, 180)

  const line = createEvent({
    scrollWidth: 1200,
    clientWidth: 600,
    scrollLeft: 50,
    deltaY: 3,
    deltaMode: 1,
  })
  handleHorizontalWheel(line.event)
  assert.equal(line.isPrevented(), true)
  assert.equal(line.el.scrollLeft, 146)
})

test('leaves native horizontal trackpad gestures untouched', () => {
  const { el, event, isPrevented } = createEvent({
    scrollWidth: 1200,
    clientWidth: 600,
    scrollLeft: 100,
    deltaX: 60,
    deltaY: 20,
  })
  handleHorizontalWheel(event)
  assert.equal(isPrevented(), false)
  assert.equal(el.scrollLeft, 100)
})

test('releases scroll to parent page at left and right edges', () => {
  const leftEdge = createEvent({
    scrollWidth: 1200,
    clientWidth: 600,
    scrollLeft: 0,
    deltaY: -100,
  })
  handleHorizontalWheel(leftEdge.event)
  assert.equal(leftEdge.isPrevented(), false)
  assert.equal(leftEdge.el.scrollLeft, 0)

  const rightEdge = createEvent({
    scrollWidth: 1200,
    clientWidth: 600,
    scrollLeft: 600,
    deltaY: 100,
  })
  handleHorizontalWheel(rightEdge.event)
  assert.equal(rightEdge.isPrevented(), false)
  assert.equal(rightEdge.el.scrollLeft, 600)
})
