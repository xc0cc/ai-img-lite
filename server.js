import express from 'express'
import { existsSync } from 'fs'
import { join, dirname, extname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const app = express()
app.disable('x-powered-by')

if (process.env.TRUST_PROXY) {
  const raw = process.env.TRUST_PROXY.trim()
  if (raw === 'true') app.set('trust proxy', true)
  else if (raw === 'false') app.set('trust proxy', false)
  else if (/^\d+$/.test(raw)) app.set('trust proxy', Number(raw))
  else app.set('trust proxy', raw)
}

const CSP_CONNECT_SRC = process.env.CSP_CONNECT_SRC || "'self' https:"
const CSP_IMG_SRC = process.env.CSP_IMG_SRC || "'self' data: blob: https:"
const MAX_RATE_LIMIT_ENTRIES = 10000

// Rate limiting (in-memory with bounded size)
const rateLimitMap = new Map()
function pruneRateLimitMap(now) {
  for (const [ip, entry] of rateLimitMap) {
    if (now > entry.reset) rateLimitMap.delete(ip)
  }
  while (rateLimitMap.size >= MAX_RATE_LIMIT_ENTRIES) {
    const oldestKey = rateLimitMap.keys().next().value
    if (oldestKey === undefined) break
    rateLimitMap.delete(oldestKey)
  }
}

app.use((req, res, next) => {
  const ip = req.ip || req.socket.remoteAddress || 'unknown'
  const now = Date.now()
  const windowMs = 60000 // 1 minute
  const max = 300

  if (!rateLimitMap.has(ip)) {
    if (rateLimitMap.size >= MAX_RATE_LIMIT_ENTRIES) {
      pruneRateLimitMap(now)
    }
    rateLimitMap.set(ip, { count: 1, reset: now + windowMs })
    return next()
  }
  const entry = rateLimitMap.get(ip)
  if (now > entry.reset) {
    entry.count = 1
    entry.reset = now + windowMs
    return next()
  }
  if (entry.count >= max) return res.status(429).send('Too Many Requests')
  entry.count++
  next()
})

// Clean up stale entries every 5 minutes
setInterval(() => {
  pruneRateLimitMap(Date.now())
}, 300000).unref()

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('X-XSS-Protection', '0')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src ${CSP_IMG_SRC}`,
    `connect-src ${CSP_CONNECT_SRC}`,
    "font-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; '))
  next()
})

const distDir = join(__dirname, 'dist')
const indexHtmlPath = join(distDir, 'index.html')

// Static files with caching
app.use(express.static(distDir, {
  maxAge: '1d',
  setHeaders(res, path) {
    if (path.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache')
    }
  }
}))

app.get('*', (req, res) => {
  const ext = extname(req.path || '')
  if (ext && ext.toLowerCase() !== '.html') {
    return res.status(404).type('text/plain').send('Not Found')
  }
  if (!existsSync(indexHtmlPath)) {
    return res.status(503).type('text/plain').send('Frontend build not found. Run "npm run build" first.')
  }
  res.setHeader('Cache-Control', 'no-cache')
  return res.sendFile(indexHtmlPath)
})

const PORT = process.env.PORT || 3001
app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`))
