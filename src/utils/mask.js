import { t } from '../i18n/index.js'

function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = (err) => {
      URL.revokeObjectURL(url)
      reject(err)
    }
    img.src = url
  })
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error(t('mask.errEncodePng')))
    }, 'image/png')
  })
}

/**
 * 将涂抹画布（alpha > 10 表示待重绘区）导出为 OpenAI 标准透明 PNG Mask：
 * - 涂抹区：rgba(0, 0, 0, 0)（透明 = 重绘）
 * - 未涂抹区：rgba(0, 0, 0, 255)（不透明黑 = 保留）
 */
export async function exportMaskPngFromPaintCanvas(paintCanvas) {
  if (!paintCanvas || !paintCanvas.width || !paintCanvas.height) {
    return { blob: null, hasMask: false }
  }
  const width = paintCanvas.width
  const height = paintCanvas.height
  const paintCtx = paintCanvas.getContext('2d', { willReadFrequently: true })
  if (!paintCtx) return { blob: null, hasMask: false }

  const srcData = paintCtx.getImageData(0, 0, width, height)
  const src = srcData.data

  const outCanvas = document.createElement('canvas')
  outCanvas.width = width
  outCanvas.height = height
  const outCtx = outCanvas.getContext('2d')
  if (!outCtx) return { blob: null, hasMask: false }

  const outData = outCtx.createImageData(width, height)
  const dst = outData.data
  let paintedPixels = 0

  for (let i = 0; i < src.length; i += 4) {
    if (src[i + 3] > 10) {
      paintedPixels++
      dst[i] = 0
      dst[i + 1] = 0
      dst[i + 2] = 0
      dst[i + 3] = 0
    } else {
      dst[i] = 0
      dst[i + 1] = 0
      dst[i + 2] = 0
      dst[i + 3] = 255
    }
  }

  if (paintedPixels === 0) {
    return { blob: null, hasMask: false }
  }

  outCtx.putImageData(outData, 0, 0)
  const blob = await canvasToPngBlob(outCanvas)
  return { blob, hasMask: true }
}

/**
 * 将标准透明 PNG Mask 还原到涂抹画布（红笔迹便于继续编辑）。
 */
export async function loadMaskBlobToPaintCanvas(maskBlob, paintCanvas) {
  if (!maskBlob || !paintCanvas || !paintCanvas.width || !paintCanvas.height) return
  const width = paintCanvas.width
  const height = paintCanvas.height
  const img = await loadImageFromBlob(maskBlob)

  const tmpCanvas = document.createElement('canvas')
  tmpCanvas.width = width
  tmpCanvas.height = height
  const tmpCtx = tmpCanvas.getContext('2d', { willReadFrequently: true })
  if (!tmpCtx) return
  tmpCtx.drawImage(img, 0, 0, width, height)

  const maskData = tmpCtx.getImageData(0, 0, width, height).data
  const paintCtx = paintCanvas.getContext('2d')
  if (!paintCtx) return
  const outData = paintCtx.createImageData(width, height)
  const dst = outData.data

  for (let i = 0; i < maskData.length; i += 4) {
    if (maskData[i + 3] < 128) {
      dst[i] = 239
      dst[i + 1] = 68
      dst[i + 2] = 68
      dst[i + 3] = 255
    } else {
      dst[i] = 0
      dst[i + 1] = 0
      dst[i + 2] = 0
      dst[i + 3] = 0
    }
  }

  paintCtx.putImageData(outData, 0, 0)
}

/**
 * 为 Chat 多模态接口生成“原图 + 半透明红色涂抹标记”引导图。
 */
export async function buildHighlightedOverlayBlob(sourceBlob, maskBlob) {
  if (!sourceBlob || !maskBlob || typeof document === 'undefined') {
    throw new Error(t('mask.errMissingSource'))
  }
  const [sourceImg, maskImg] = await Promise.all([
    loadImageFromBlob(sourceBlob),
    loadImageFromBlob(maskBlob),
  ])
  const width = sourceImg.naturalWidth || sourceImg.width
  const height = sourceImg.naturalHeight || sourceImg.height
  if (!width || !height) {
    throw new Error(t('mask.errReadSize'))
  }

  const outCanvas = document.createElement('canvas')
  outCanvas.width = width
  outCanvas.height = height
  const outCtx = outCanvas.getContext('2d')
  if (!outCtx) throw new Error(t('mask.errCanvasCtx'))
  outCtx.drawImage(sourceImg, 0, 0, width, height)

  const maskCanvas = document.createElement('canvas')
  maskCanvas.width = width
  maskCanvas.height = height
  const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true })
  if (!maskCtx) return canvasToPngBlob(outCanvas)
  maskCtx.drawImage(maskImg, 0, 0, width, height)

  const maskData = maskCtx.getImageData(0, 0, width, height).data
  const overlayCanvas = document.createElement('canvas')
  overlayCanvas.width = width
  overlayCanvas.height = height
  const overlayCtx = overlayCanvas.getContext('2d')
  if (!overlayCtx) return canvasToPngBlob(outCanvas)

  const overlayData = overlayCtx.createImageData(width, height)
  const dst = overlayData.data
  for (let i = 0; i < maskData.length; i += 4) {
    if (maskData[i + 3] < 128) {
      dst[i] = 239
      dst[i + 1] = 68
      dst[i + 2] = 68
      dst[i + 3] = 255
    } else {
      dst[i + 3] = 0
    }
  }
  overlayCtx.putImageData(overlayData, 0, 0)

  outCtx.save()
  outCtx.globalAlpha = 0.55
  outCtx.drawImage(overlayCanvas, 0, 0, width, height)
  outCtx.restore()

  return canvasToPngBlob(outCanvas)
}
