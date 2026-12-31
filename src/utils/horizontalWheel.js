export function handleHorizontalWheel(e) {
  const el = e?.currentTarget
  if (!el) return

  const maxScrollLeft = el.scrollWidth - el.clientWidth
  if (maxScrollLeft <= 1) return

  if (Math.abs(e.deltaX) >= Math.abs(e.deltaY) || e.deltaY === 0) return

  let delta = e.deltaY
  if (e.deltaMode === 1) {
    delta = e.deltaY * 32
  } else if (e.deltaMode === 2) {
    delta = e.deltaY * el.clientWidth
  }

  if ((delta < 0 && el.scrollLeft <= 0) || (delta > 0 && el.scrollLeft >= maxScrollLeft - 1)) {
    return
  }

  e.preventDefault()
  el.scrollLeft += delta
}
