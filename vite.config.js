import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

function singleFilePlugin() {
  return {
    name: 'single-file-inline',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const htmlEntry = Object.entries(bundle).find(
        ([fileName, item]) => item.type === 'asset' && fileName === 'index.html'
      )
      if (!htmlEntry) return

      const [, htmlAsset] = htmlEntry
      const jsChunks = []
      const cssAssets = []

      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type === 'chunk' && fileName.endsWith('.js')) {
          jsChunks.push([fileName, item.code])
        } else if (item.type === 'asset' && fileName.endsWith('.css')) {
          const css = typeof item.source === 'string'
            ? item.source
            : Buffer.from(item.source).toString('utf8')
          cssAssets.push([fileName, css])
        }
      }

      let html = typeof htmlAsset.source === 'string'
        ? htmlAsset.source
        : Buffer.from(htmlAsset.source).toString('utf8')

      // 移除 modulepreload 链接
      html = html.replace(/<link\b[^>]*rel=["']modulepreload["'][^>]*>\s*/gi, '')

      // 内联 CSS
      if (cssAssets.length > 0) {
        const combinedCss = cssAssets.map(([, css]) => css).join('\n')
        const styleTag = `<style>${combinedCss}</style>`
        const linkRegex = /<link\b[^>]*rel=["']stylesheet["'][^>]*>/i
        if (linkRegex.test(html)) {
          html = html.replace(linkRegex, () => styleTag)
          html = html.replace(/<link\b[^>]*rel=["']stylesheet["'][^>]*>\s*/gi, '')
        } else {
          html = html.replace(/<\/head>/i, () => `${styleTag}\n</head>`)
        }
      }

      // 内联 JS：先移除原 module script（Vite 会把它放到 <head>），再统一插入到 </body> 前，
      // 确保普通 <script> 执行时 <div id="app"></div> 已解析。使用回调函数避免 $&/$$/$' 被误解析。
      if (jsChunks.length > 0) {
        const combinedJs = jsChunks
          .map(([, code]) => code.replace(/<\/script/gi, '<\\/script'))
          .join('\n')
        const scriptTag = `<script>${combinedJs}</script>`
        html = html.replace(/<script\b[^>]*type=["']module["'][^>]*src=["'][^"']+["'][^>]*><\/script>\s*/gi, '')
        html = html.replace(/<\/body>/i, () => `${scriptTag}\n</body>`)
      }

      // 内联 <link> 或 JS 引用的图片资产（favicon / apple-touch-icon / logo）
      const jsChunkMap = new Map(jsChunks)
      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type !== 'asset' || !/\.(png|jpe?g|webp|ico|svg)$/i.test(fileName)) continue
        const ext = fileName.split('.').pop().toLowerCase()
        const mime = ext === 'jpg' || ext === 'jpeg'
          ? 'image/jpeg'
          : ext === 'svg'
            ? 'image/svg+xml'
            : ext === 'ico'
              ? 'image/x-icon'
              : `image/${ext}`
        const base64 = Buffer.from(item.source).toString('base64')
        const dataUrl = `data:${mime};base64,${base64}`
        const escaped = fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const refRegex = new RegExp(`(["'])(?:\\.\\/|\\/)?${escaped}(["'])`, 'g')
        let replaced = false
        if (refRegex.test(html)) {
          html = html.replace(refRegex, (_match, prefix, suffix) => `${prefix}${dataUrl}${suffix}`)
          replaced = true
        }
        for (const [chunkName, code] of jsChunkMap) {
          const jsRefRegex = new RegExp(`(["'])(?:\\.\\/|\\/)?${escaped}(["'])`, 'g')
          if (jsRefRegex.test(code)) {
            jsChunkMap.set(chunkName, code.replace(jsRefRegex, (_match, prefix, suffix) => `${prefix}${dataUrl}${suffix}`))
            replaced = true
          }
        }
        if (replaced) delete bundle[fileName]
      }
      for (let i = 0; i < jsChunks.length; i++) {
        jsChunks[i][1] = jsChunkMap.get(jsChunks[i][0])
      }

      // 重新把可能被替换过的 JS 写入 HTML
      if (jsChunks.length > 0) {
        const combinedJs = jsChunks
          .map(([, code]) => code.replace(/<\/script/gi, '<\\/script'))
          .join('\n')
        const scriptTag = `<script>${combinedJs}</script>`
        html = html.replace(/<script>[\s\S]*<\/script>\s*<\/body>/i, () => `${scriptTag}\n</body>`)
      }

      htmlAsset.source = html

      for (const [fileName] of jsChunks) delete bundle[fileName]
      for (const [fileName] of cssAssets) delete bundle[fileName]
    },
  }
}

export default defineConfig(({ mode }) => {
  if (mode === 'single') {
    return {
      base: './',
      publicDir: false,
      plugins: [vue(), singleFilePlugin()],
      build: {
        outDir: 'dist-single',
        cssCodeSplit: false,
        assetsInlineLimit: 100000000,
        rollupOptions: {
          output: {
            inlineDynamicImports: true,
            format: 'iife',
          },
        },
      },
    }
  }

  return {
    plugins: [vue()],
  }
})
