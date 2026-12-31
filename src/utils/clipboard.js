import { base64ToBlob } from './image.js'

export async function copyTextToClipboard(text) {
  const str = String(text ?? '')
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(str)
    return
  }
  const ta = document.createElement('textarea')
  ta.value = str
  ta.style.position = 'fixed'
  ta.style.left = '-9999px'
  document.body.appendChild(ta)
  ta.select()
  const ok = document.execCommand('copy')
  document.body.removeChild(ta)
  if (!ok) throw new Error('浏览器不支持自动复制')
}

async function convertBlobToPng(blob) {
  if (blob.type === 'image/png') return blob
  if (typeof document === 'undefined' || typeof URL === 'undefined') return blob
  const url = URL.createObjectURL(blob)
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = reject
      el.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth || img.width
    canvas.height = img.naturalHeight || img.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return blob
    ctx.drawImage(img, 0, 0)
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
    return png || blob
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function copyImageResultToClipboard(result) {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('当前浏览器或非 HTTPS 环境不支持直接复制图片，请改用下载')
  }
  let blob = null
  if (result?.blob) {
    blob = result.blob
  } else if (result?.base64) {
    blob = base64ToBlob(result.base64, result.mimeType || 'image/png')
  } else if (result?.url) {
    const res = await fetch(result.url)
    if (!res.ok) throw new Error(`拉取远程图片失败（HTTP ${res.status}）`)
    blob = await res.blob()
  }
  if (!blob) throw new Error('没有可复制的图片数据')

  const pngBlob = await convertBlobToPng(blob)
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
}
