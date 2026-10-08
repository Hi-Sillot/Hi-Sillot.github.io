import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createServer, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const distDir = fileURLToPath(new URL('../../docs/.vuepress/dist/', import.meta.url))
const serverScript = fileURLToPath(new URL('../../scripts/static-server.mjs', import.meta.url))
// 中文名 chunk 是回归核心：decodeURIComponent 缺失时该文件永远 stat 失败
const fixtureName = '中文夹具-a1b2c3.js'
const fixturePath = join(distDir, 'assets', fixtureName)
const distExists = existsSync(distDir)

interface RawResponse {
  status: number
  contentType: string | undefined
  body: string
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo
      probe.close((err) => (err ? reject(err) : resolve(port)))
    })
    probe.once('error', reject)
  })
}

function rawGet(port: number, path: string): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => (body += chunk))
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          contentType: res.headers['content-type'],
          body,
        }),
      )
    })
    req.on('error', reject)
    req.end()
  })
}

describe.skipIf(!distExists)('static-server', () => {
  let child: ChildProcess
  let port: number

  beforeAll(async () => {
    mkdirSync(join(distDir, 'assets'), { recursive: true })
    writeFileSync(fixturePath, 'export const fixture = 1\n')

    // 传 0 时脚本日志打印的是 0 而非实际端口，这里显式取空闲端口
    port = await freePort()
    child = spawn('node', [serverScript, String(port)], { stdio: ['ignore', 'pipe', 'pipe'] })
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('static-server did not start in time')), 10_000)
      child.stdout!.on('data', (buf: Buffer) => {
        if (buf.toString().includes(`http://0.0.0.0:${port}/`)) {
          clearTimeout(timer)
          resolve()
        }
      })
      child.once('exit', (code) => reject(new Error(`static-server exited early: ${code}`)))
    })
  }, 15_000)

  afterAll(() => {
    child?.kill()
    rmSync(fixturePath, { force: true })
  })

  it('serves percent-encoded non-ASCII asset as javascript (regression: 下载-*.js)', async () => {
    const res = await rawGet(port, `/assets/${encodeURIComponent(fixtureName)}`)
    expect(res.status).toBe(200)
    expect(res.contentType).toContain('application/javascript')
    expect(res.body).toContain('export const fixture')
  })

  it('serves non-ASCII asset with cache-bust query', async () => {
    const res = await rawGet(port, `/assets/${encodeURIComponent(fixtureName)}?t=1791496565082`)
    expect(res.status).toBe(200)
    expect(res.contentType).toContain('application/javascript')
  })

  it('returns 404 for missing asset instead of index.html', async () => {
    // 回退 HTML 会让 JS import 拿到 text/html，chunk 失败无法被重试机制识别
    const res = await rawGet(port, '/assets/no-such-file-xyz.js')
    expect(res.status).toBe(404)
    expect(res.contentType).not.toContain('text/html')
  })

  it('falls back to index.html for SPA routes without extension', async () => {
    const res = await rawGet(port, '/some/spa/route/')
    expect(res.status).toBe(200)
    expect(res.contentType).toContain('text/html')
    expect(res.body).toContain('<div id="app"')
  })

  it('falls back to index.html for missing .html paths', async () => {
    const res = await rawGet(port, '/some/page.html')
    expect(res.status).toBe(200)
    expect(res.contentType).toContain('text/html')
  })

  it('blocks path traversal', async () => {
    const res = await rawGet(port, '/../../etc/passwd')
    expect(res.status).toBe(403)
  })
})
