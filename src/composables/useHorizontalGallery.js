import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { handleHorizontalWheel } from '../utils/horizontalWheel.js'

export function useHorizontalGallery(scrollElRef, watchSource) {
  const canScrollLeft = ref(false)
  const canScrollRight = ref(false)
  let resizeObserver = null
  let observedEl = null

  function updateScrollState() {
    const el = scrollElRef.value
    if (!el) {
      canScrollLeft.value = false
      canScrollRight.value = false
      return
    }
    const max = el.scrollWidth - el.clientWidth
    canScrollLeft.value = el.scrollLeft > 2
    canScrollRight.value = max > 2 && el.scrollLeft < max - 2
  }

  function onGalleryWheel(e) {
    handleHorizontalWheel(e)
    updateScrollState()
  }

  function scrollByStep(direction) {
    const el = scrollElRef.value
    if (!el) return
    const step = Math.max(178, Math.round(el.clientWidth * 0.75))
    el.scrollBy({ left: direction * step, behavior: 'smooth' })
  }

  watch(scrollElRef, async (el) => {
    if (resizeObserver && observedEl) {
      resizeObserver.unobserve(observedEl)
      observedEl = null
    }
    if (el && typeof ResizeObserver !== 'undefined') {
      if (!resizeObserver) {
        resizeObserver = new ResizeObserver(updateScrollState)
      }
      resizeObserver.observe(el)
      observedEl = el
    }
    await nextTick()
    updateScrollState()
  }, { immediate: true })

  watch(watchSource, async () => {
    await nextTick()
    updateScrollState()
  }, { deep: true })

  onBeforeUnmount(() => {
    if (resizeObserver) {
      resizeObserver.disconnect()
      resizeObserver = null
    }
    observedEl = null
  })

  return {
    canScrollLeft,
    canScrollRight,
    updateScrollState,
    onGalleryWheel,
    scrollByStep,
  }
}
