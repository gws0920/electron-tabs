#!/usr/bin/env node
/**
 * 浏览器冒烟测试（CI 用，也可本地跑）：
 *   npm run build && npm run smoke
 *
 * 起一个静态服务 → 用真实 Chromium 打开 examples/demo/index.html（用的是 dist 构建产物）
 * → 断言：渲染、拖拽排序、边缘分屏、拖出窗口、无控制台报错。
 *
 * 环境变量：
 *   CHROMIUM_PATH  指定浏览器可执行文件（本地复用已有 Chromium 时用）
 *   SMOKE_SHOTS    传目录则顺手把关键帧截图存下来（CI 里用来存 artifact）
 */

import { createServer } from 'node:http'
import { mkdir, readFile } from 'node:fs/promises'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const PAGE = 'examples/demo/index.html'
const SHOTS = process.env.SMOKE_SHOTS ? resolve(process.env.SMOKE_SHOTS) : null

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}

function startServer() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '')
      const file = resolve(join(ROOT, rel))
      if (file !== ROOT && !file.startsWith(ROOT + sep)) {
        res.writeHead(403).end('forbidden')
        return
      }
      const body = await readFile(file)
      res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' })
      res.end(body)
    } catch {
      res.writeHead(404).end('not found')
    }
  })
  return new Promise((done) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      done({ server, url: `http://127.0.0.1:${port}/${PAGE}` })
    })
  })
}

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok) })
  const suffix = detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${suffix}`)
}

const snapshot = (page) =>
  page.evaluate(() => {
    const s = window.__tabs.store.getSnapshot()
    const panes = []
    const walk = (n) => {
      if (n.type === 'pane') panes.push({ id: n.id, tabs: n.tabs, active: n.activeId })
      else {
        walk(n.a)
        walk(n.b)
      }
    }
    walk(s.root)
    return { rev: s.rev, layout: s.layout, panes, total: Object.keys(s.tabs).length }
  })

const rectOf = (page, selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 }
  }, selector)

async function drag(page, from, to, steps = 14) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps)
    await page.waitForTimeout(12)
  }
  await page.waitForTimeout(60)
  await page.mouse.up()
  await page.waitForTimeout(300)
}

const { server, url } = await startServer()
let browser
try {
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox'],
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const problems = []
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`[console] ${m.text()}`)
  })
  page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`))
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().includes('favicon')) problems.push(`[http ${r.status()}] ${r.url()}`)
  })

  await page.goto(url)
  await page.waitForSelector('.et-tab', { timeout: 15000 })
  await page.waitForTimeout(400)

  const s0 = await snapshot(page)
  check('渲染 5 个标签 / 1 个面板', s0.total === 5 && s0.panes.length === 1, s0)
  check(
    '内容区由宿主渲染',
    (await page.locator('.et-content:not([hidden]) .page').count()) === 1,
  )
  if (SHOTS) {
    await mkdir(SHOTS, { recursive: true })
    await page.screenshot({ path: join(SHOTS, 'smoke-01-initial.png') })
  }

  // 拖拽排序
  const from = await rectOf(page, '.et-tab[data-tab="t4"]')
  const to = await rectOf(page, '.et-tab[data-tab="t2"]')
  await drag(page, { x: from.cx, y: from.cy }, { x: to.x + 3, y: to.cy })
  const s1 = await snapshot(page)
  const order = s1.panes[0].tabs
  check('拖拽排序生效', order.indexOf('t4') < order.indexOf('t2'), order)

  // 拖到右边缘 → 左右分屏
  const content = await rectOf(page, '.et-content:not([hidden])')
  const t3 = await rectOf(page, '.et-tab[data-tab="t3"]')
  await drag(page, { x: t3.cx, y: t3.cy }, { x: content.x + content.w - 8, y: content.cy })
  const s2 = await snapshot(page)
  check('拖到边缘自动分屏', s2.panes.length === 2, s2.panes.map((p) => p.tabs))
  check('分屏后标签未丢失', s2.total === 5, s2.total)
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'smoke-02-split.png') })

  // 嵌套分屏（先左右再上下）
  const right = s2.panes[1].id
  const rightContent = await rectOf(page, `.et-content[data-pane="${right}"]:not([hidden])`)
  const moving = s2.panes[0].tabs[s2.panes[0].tabs.length - 1]
  const movingRect = await rectOf(page, `#tabs .et-tab[data-tab="${moving}"]`)
  await drag(
    page,
    { x: movingRect.cx, y: movingRect.cy },
    { x: rightContent.cx, y: rightContent.y + rightContent.h - 8 },
  )
  const s3 = await snapshot(page)
  check('嵌套分屏后仍是 5 个标签', s3.panes.length === 3 && s3.total === 5, {
    panes: s3.panes.map((p) => p.tabs),
    total: s3.total,
  })

  // 拖出窗口 → 新窗口
  const t1 = await rectOf(page, '#tabs .et-tab[data-tab="t1"]')
  await drag(page, { x: t1.cx, y: t1.cy }, { x: 1300, y: 420 })
  await page.waitForTimeout(300)
  check('拖到应用外创建新窗口', (await page.locator('.demo-win.is-float').count()) === 1)
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'smoke-03-tear-off.png') })

  // 布局 / 主题切换
  await page.click('#seg-layout button[data-v="side"]')
  await page.waitForTimeout(250)
  check(
    '切换为左侧布局',
    (await page.evaluate(() => document.querySelector('#tabs .et-root').dataset.layout)) === 'side',
  )
  await page.click('#seg-layout button[data-v="top"]')
  await page.click('#seg-theme button[data-v="dark"]')
  await page.waitForTimeout(250)
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'smoke-04-dark.png') })

  check('控制台无报错', problems.length === 0, problems.slice(0, 5))
} finally {
  await browser?.close()
  server.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\n== ${results.length - failed.length}/${results.length} 通过 ==`)
process.exit(failed.length ? 1 : 0)
