import { createServer } from 'http'
import { readFile, stat } from 'fs/promises'
import { join, extname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const distDir = join(__dirname, '..', 'docs', '.vuepress', 'dist')
const port = parseInt(process.argv[2] || '5858', 10)

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.webp': 'image/webp',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8',
}

// 任何扩展名都可能是真实资源（dist 中存在中文名 chunk，如 下载-BvbBz4i_.js）
const ASSET_PATH_RE = /\.[A-Za-z0-9]+$/

function send(res, status, contentType, data) {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': data.length,
    'Cache-Control': 'no-cache',
    'Access-Control-Allow-Origin': '*',
  })
  res.end(data)
}

const server = createServer(async (req, res) => {
  let urlPath
  try {
    // 必须 decode，否则百分号编码的中文文件名（下载-xxx.js）stat 必然失败
    urlPath = decodeURIComponent(req.url.split('?')[0])
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain' })
    res.end('Bad Request')
    return
  }
  if (urlPath.endsWith('/')) urlPath += 'index.html'

  const filePath = join(distDir, urlPath)
  // 防目录穿越
  if (!filePath.startsWith(distDir)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' })
    res.end('Forbidden')
    return
  }

  try {
    const fileStat = await stat(filePath)
    if (!fileStat.isFile()) throw new Error('not a file')

    const ext = extname(filePath).toLowerCase()
    const contentType = mimeTypes[ext] || 'application/octet-stream'
    const data = await readFile(filePath)
    send(res, 200, contentType, data)
  } catch {
    // 非 HTML 资源缺失时必须 404：回退 index.html 会让 JS import 拿到 HTML，
    // 导致 chunk 加载失败无法被重试机制正确识别；HTML 缺失则继续 SPA 回退
    if (ASSET_PATH_RE.test(urlPath) && !urlPath.endsWith('.html')) {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('Not Found')
      return
    }
    try {
      const indexPath = join(distDir, 'index.html')
      const data = await readFile(indexPath)
      send(res, 200, 'text/html; charset=utf-8', data)
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('Not Found')
    }
  }
})

server.listen(port, '0.0.0.0', () => {
  console.log(`Static server running at http://0.0.0.0:${port}/`)
  console.log(`Serving: ${distDir}`)
})
