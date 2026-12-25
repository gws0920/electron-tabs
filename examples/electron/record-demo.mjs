#!/usr/bin/env node
/**
 * 录制 README 用的 Electron 演示视频（一次性脚本，产物在 docs/）。
 *
 *   node examples/electron/record-demo.mjs
 *
 * 做法：起一个 1440×900 的 Xvfb → 用 ffmpeg x11grab 录整块屏幕（这样能同时拍到主窗口和
 * tear-off 出来的新窗口）→ 用 playwright 的 `_electron` 真实启动 examples/electron 并按
 * 慢节奏走一遍功能 → 收尾裁掉首尾空白 → 输出：
 *   docs/demo-electron.mp4（H.264）
 *   docs/demo-electron.gif（10fps、宽 880，供 README 内联）
 *
 * 系统光标 x11grab 拍不到，所以在每个渲染进程里注入一个跟随 pointermove 的演示光标。
 */

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const require = createRequire(import.meta.url)

/** 找一个没被占用的 X display */
function pickDisplay() {
  for (let n = 99; n < 140; n += 1) {
    if (!existsSync(`/tmp/.X${n}-lock`)) return `:${n}`
  }
  throw new Error('找不到空闲的 X display')
}
const DISPLAY_NUM = pickDisplay()
const SCREEN = { width: 1440, height: 900 }
const TMP = '/tmp/et-record'
const RAW = path.join(TMP, 'raw.mp4')
const OUT_MP4 = path.join(ROOT, 'docs', 'demo-electron.mp4')
const OUT_GIF = path.join(ROOT, 'docs', 'demo-electron.gif')

/** 录屏里的主窗口位置（比默认小一点，给 tear-off 新窗口留出位置） */
const MAIN_BOUNDS = { x: 40, y: 50, width: 800, height: 640 }

mkdirSync(TMP, { recursive: true })
mkdirSync(path.dirname(OUT_MP4), { recursive: true })

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/* ------------------------------------------------------------------ */
/* 环境：Xvfb + 桌面底色 + ffmpeg                                      */
/* ------------------------------------------------------------------ */

const children = []
function track(child) {
  children.push(child)
  return child
}

function cleanup() {
  for (const child of children) {
    try {
      child.kill('SIGKILL')
    } catch {
      /* ignore */
    }
  }
}
process.on('exit', cleanup)
process.on('SIGINT', () => {
  cleanup()
  process.exit(130)
})

const xvfb = track(
  spawn('Xvfb', [DISPLAY_NUM, '-screen', '0', `${SCREEN.width}x${SCREEN.height}x24`, '-nolisten', 'tcp'], {
    stdio: 'ignore',
  }),
)
// 等 X server 起来
for (let i = 0; i < 60; i += 1) {
  const probe = spawnSync('xdpyinfo', ['-display', DISPLAY_NUM], { stdio: 'ignore' })
  if (probe.status === 0) break
  await sleep(200)
}
spawnSync('xsetroot', ['-display', DISPLAY_NUM, '-solid', '#1d2330'], { stdio: 'ignore' })

const ffmpeg = track(
  spawn(
    'ffmpeg',
    [
      '-y',
      '-f', 'x11grab',
      '-draw_mouse', '0', // 系统光标不动，演示光标由渲染进程注入
      '-framerate', '30',
      '-video_size', `${SCREEN.width}x${SCREEN.height}`,
      '-i', `${DISPLAY_NUM}.0`,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '14',
      '-pix_fmt', 'yuv420p',
      RAW,
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] },
  ),
)
let ffmpegLog = ''
ffmpeg.stderr.on('data', (buf) => {
  ffmpegLog += String(buf)
})
await sleep(1200)
const recordStart = Date.now()

/* ------------------------------------------------------------------ */
/* 演示光标（每个窗口一份）                                            */
/* ------------------------------------------------------------------ */

async function installCursor(page) {
  await page.evaluate(() => {
    if (window.__demoCursor) return
    const cur = document.createElement('div')
    cur.style.cssText =
      'position:fixed;left:0;top:0;z-index:99999;pointer-events:none;transform:translate(-400px,-400px);will-change:transform;transition:opacity .12s'
    cur.innerHTML =
      '<svg width="22" height="22" viewBox="0 0 22 22" style="position:absolute;left:-3px;top:-2px"><path d="M3 2l14 8.5-6.2 1.4 3.6 6.6-2.4 1.3-3.6-6.6L3 17z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>' +
      '<i style="position:absolute;left:-13px;top:-13px;width:26px;height:26px;border-radius:50%;border:2px solid #4A63D8;opacity:0;transition:opacity .16s"></i>'
    document.body.appendChild(cur)
    const ring = cur.querySelector('i')
    document.addEventListener('pointermove', (e) => {
      cur.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`
    }, true)
    document.addEventListener('pointerdown', () => { ring.style.opacity = '0.85' }, true)
    document.addEventListener('pointerup', () => { ring.style.opacity = '0' }, true)
    window.__demoCursor = {
      show() { cur.style.opacity = '1' },
      hide() { cur.style.opacity = '0' },
      set(x, y) { cur.style.transform = `translate(${x}px, ${y}px)` },
    }
  })
}

const cursor = (page, op, ...args) =>
  page.evaluate(([name, a]) => window.__demoCursor[name](...a), [op, args])

/* ------------------------------------------------------------------ */
/* 鼠标动作（慢节奏，便于看清）                                        */
/* ------------------------------------------------------------------ */

const pointer = new Map() // page → 当前指针位置（客户区坐标）

async function glide(page, to, { steps = 18, pause = 16 } = {}) {
  const from = pointer.get(page) ?? { x: 40, y: 40 }
  for (let i = 1; i <= steps; i += 1) {
    const x = from.x + ((to.x - from.x) * i) / steps
    const y = from.y + ((to.y - from.y) * i) / steps
    await page.mouse.move(x, y)
    await sleep(pause)
  }
  pointer.set(page, { x: to.x, y: to.y })
}

const rectOf = (page, selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 }
  }, selector)

async function hover(page, selector, opts) {
  const r = await rectOf(page, selector)
  if (!r) throw new Error(`找不到元素：${selector}`)
  await glide(page, { x: r.cx, y: r.cy }, opts)
  return r
}

async function click(page, selector, { settle = 420 } = {}) {
  await hover(page, selector, { steps: 14, pause: 18 })
  await sleep(160)
  await page.mouse.down()
  await sleep(110)
  await page.mouse.up()
  await sleep(settle)
}

async function slowDrag(page, from, to, { steps = 30, pause = 30, hold = 520, after = 780 } = {}) {
  await glide(page, from, { steps: 14, pause: 18 })
  await sleep(180)
  await page.mouse.down()
  await sleep(160)
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps)
    await sleep(pause)
  }
  await sleep(hold)
  await page.mouse.up()
  await sleep(after)
}

/** 找出片头黑场结束的时刻（x11grab 刚起录时 X root 还没画出来，会先黑几帧） */
function firstNonBlack(file) {
  const probe = spawnSync(
    'ffmpeg',
    [
      '-hide_banner', '-i', file,
      '-vf', 'blackdetect=d=0.03:pic_th=0.98:pix_th=0.05',
      '-an', '-f', 'null', '-',
    ],
    { encoding: 'utf8' },
  )
  const text = `${probe.stderr ?? ''}${probe.stdout ?? ''}`
  let end = null
  for (const m of text.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)) {
    if (Number(m[1]) <= 0.2) end = Number(m[2]) // 只认片头那一段黑场
  }
  return end
}

const snap = (page) =>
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
    return { panes, order: s.order, total: Object.keys(s.tabs).length, titles: Object.fromEntries(Object.values(s.tabs).map((t) => [t.id, t.title])) }
  })

/* ------------------------------------------------------------------ */
/* 正片                                                                */
/* ------------------------------------------------------------------ */

const electronPath = require('electron')
const app = await electron.launch({
  executablePath: electronPath,
  args: [HERE],
  cwd: HERE,
  env: { ...process.env, DISPLAY: DISPLAY_NUM },
})
app.process().stdout?.on('data', (buf) => {
  for (const line of String(buf).split('\n')) if (line.startsWith('[example]')) console.log(`  main › ${line}`)
})

let actionStart = 0
let exitCode = 1
try {
  const page = app.windows()[0] ?? (await app.firstWindow())
  await page.waitForSelector('.et-tab', { timeout: 20000 })
  await app.evaluate(({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0].setBounds(bounds), MAIN_BOUNDS)
  await sleep(700)
  await installCursor(page)
  await cursor(page, 'set', 380, 300)
  pointer.set(page, { x: 380, y: 300 })
  await sleep(600)
  actionStart = Date.now()
  console.log(`录制开始：${((actionStart - recordStart) / 1000).toFixed(2)}s`)

  /* 1. 拖拽排序 */
  const from1 = await rectOf(page, '#tabs .et-tab[data-tab="t4"]')
  const to1 = await rectOf(page, '#tabs .et-tab[data-tab="t2"]')
  await slowDrag(page, { x: from1.cx, y: from1.cy }, { x: to1.x + 6, y: to1.cy })
  await sleep(380)

  /* 2. 拖到右边缘 → 左右分屏 */
  const content1 = await rectOf(page, '.et-content:not([hidden])')
  const t3 = await rectOf(page, '#tabs .et-tab[data-tab="t3"]')
  await slowDrag(page, { x: t3.cx, y: t3.cy }, { x: content1.x + content1.w - 10, y: content1.cy })
  await sleep(420)

  /* 3. 嵌套分屏：把左面板最后一个标签拖到右面板内容区下边缘 */
  const s2 = await snap(page)
  const rightPane = s2.panes[1].id
  const rightContent = await rectOf(page, `.et-content[data-pane="${rightPane}"]:not([hidden])`)
  const movingId = s2.panes[0].tabs[s2.panes[0].tabs.length - 1]
  const movingRect = await rectOf(page, `#tabs .et-tab[data-tab="${movingId}"]`)
  await slowDrag(
    page,
    { x: movingRect.cx, y: movingRect.cy },
    { x: rightContent.cx, y: rightContent.y + rightContent.h - 10 },
  )
  await sleep(500)

  /* 4. 页面里的按钮：loading / 进度条 / 数字提醒 / 红点 / 固定（按钮都在页面里） */
  await click(page, '#tabs .et-tab[data-tab="t2"]', { settle: 600 })
  const act = (name) => `.et-content[data-tab="t2"] [data-act="${name}"]`
  await click(page, act('loading'), { settle: 700 })
  await click(page, act('progress'), { settle: 700 })
  await click(page, act('badge'), { settle: 500 })
  await click(page, act('badge'), { settle: 500 })
  await click(page, act('badge'), { settle: 500 })
  await click(page, act('badge'), { settle: 800 })
  await click(page, act('pin'), { settle: 900 })
  // 固定后：标题保留，hover 标签时右侧图钉换成 ×
  await hover(page, '#tabs .et-tab[data-tab="t2"]', { steps: 14, pause: 18 })
  await sleep(800)
  await click(page, act('pin'), { settle: 500 })
  await click(page, act('loading'), { settle: 500 })

  /* 5. 页面内 goto：已打开则复用 */
  await click(page, '#tabs .et-tab[data-tab="t1"]', { settle: 600 })
  await click(page, '.et-content[data-tab="t1"] [data-goto="/settings"]', { settle: 1100 })

  /* 6. 布局切换（设置页里的开关） */
  const set = (key, value) => `.et-content[data-tab="t3"] [data-set="${key}"][data-v="${value}"]`
  await click(page, set('layout', 'side'), { settle: 1300 })
  await click(page, set('layout', 'top'), { settle: 900 })

  /* 7. 主题切换（设置页里的开关） */
  await click(page, set('theme', 'dark'), { settle: 1400 })
  await click(page, set('theme', 'light'), { settle: 900 })

  /* 8. 快捷键 */
  await hover(page, '#tabs .et-tab[data-tab="t2"]', { steps: 14, pause: 18 })
  await sleep(200)
  await page.keyboard.press('Control+t')
  await sleep(1100)
  await page.keyboard.press('Control+w')
  await sleep(1000)

  /* 9. 拖出窗口 → 主进程新建 BrowserWindow */
  const before = await snap(page)
  const victimId = before.order[before.order.length - 1]
  const victimRect = await rectOf(page, `#tabs .et-tab[data-tab="${victimId}"]`)
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  const drop = { x: viewport.width + 110, y: Math.max(180, victimRect.cy) }
  const newWindowPromise = app.waitForEvent('window', { timeout: 15000 })
  await slowDrag(page, { x: victimRect.cx, y: victimRect.cy }, drop, { steps: 34, pause: 32, hold: 380, after: 300 })
  const win2 = await newWindowPromise.catch(() => null)
  await cursor(page, 'hide')
  await sleep(900)

  if (win2) {
    await win2.waitForSelector('.et-tab', { timeout: 10000 })
    await installCursor(win2)
    const mainWinId = await app.evaluate(() => globalThis.__example.getMainWindowId())
    const win2Id = (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.id))).find(
      (id) => id !== mainWinId,
    )
    const bounds = await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id).getBounds(), win2Id)
    // 新窗口里的光标从落点接着走（屏幕坐标 → 新窗口客户区坐标）
    const screenDrop = { x: MAIN_BOUNDS.x + drop.x, y: MAIN_BOUNDS.y + drop.y }
    const local = {
      x: Math.min(Math.max(screenDrop.x - bounds.x, 20), bounds.width - 20),
      y: Math.min(Math.max(screenDrop.y - bounds.y, 20), bounds.height - 20),
    }
    await cursor(win2, 'set', local.x, local.y)
    pointer.set(win2, local)
    await sleep(500)
    await hover(win2, '#tabs .et-tab', { steps: 16, pause: 20 })
    await sleep(1400)
    await click(win2, '.et-content:not([hidden]) [data-act="progress"]', { settle: 900 })

    /* 10. 关闭新窗口 → 标签交还主窗口 */
    const ids = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.id))
    const mainId = await app.evaluate(() => globalThis.__example.getMainWindowId())
    await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.close(), ids.find((id) => id !== mainId))
    let back = null
    for (let i = 0; i < 40 && !back; i += 1) {
      await sleep(150)
      back = await rectOf(page, `#tabs .et-tab[data-tab="${victimId}"]`)
    }
    if (!back) throw new Error('标签没有交还回主窗口')
    await cursor(page, 'set', back.cx, back.cy + 120)
    await cursor(page, 'show')
    pointer.set(page, { x: back.cx, y: back.cy + 120 })
    await sleep(400)
    await glide(page, { x: back.cx, y: back.cy }, { steps: 14, pause: 20 })
    await sleep(300)
    await page.mouse.down()
    await sleep(110)
    await page.mouse.up()
    await sleep(900)
  } else {
    console.error('没有等到 tear-off 新窗口')
    await cursor(page, 'show')
  }

  await sleep(250)
  const recordEnd = Date.now()
  console.log(`录制结束：${((recordEnd - recordStart) / 1000).toFixed(2)}s`)
  exitCode = 0

  /* ---------- 收尾：停录 + 转码 ---------- */
  ffmpeg.stdin.write('q')
  await Promise.race([
    new Promise((done) => ffmpeg.once('exit', done)),
    sleep(8000).then(() => ffmpeg.kill('SIGKILL')),
  ])
  await app.close().catch(() => {})

  const tsLead = Math.max(0, (actionStart - recordStart) / 1000 - 0.9)
  const blackEnd = firstNonBlack(RAW)
  // 片头有黑场就从黑场结束之后起（多留 0.04s 保险），否则按动作开始时间起
  const lead = blackEnd != null ? blackEnd + 0.04 : tsLead
  const duration = (recordEnd - actionStart) / 1000 + 0.6
  console.log(`裁剪：-ss ${lead.toFixed(2)} -t ${duration.toFixed(2)}（按时间戳 ${tsLead.toFixed(2)}，片头黑场结束于 ${blackEnd ?? '无'}）`)

  const mp4 = spawnSync(
    'ffmpeg',
    [
      '-y', '-ss', lead.toFixed(2), '-t', duration.toFixed(2), '-i', RAW,
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '22', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', OUT_MP4,
    ],
    { stdio: 'inherit' },
  )
  if (mp4.status !== 0) throw new Error('mp4 转码失败')

  const gif = spawnSync(
    'ffmpeg',
    [
      '-y', '-ss', lead.toFixed(2), '-t', duration.toFixed(2), '-i', RAW,
      '-filter_complex',
      'fps=10,scale=880:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=256:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4',
      '-loop', '0', OUT_GIF,
    ],
    { stdio: 'inherit' },
  )
  if (gif.status !== 0) throw new Error('gif 转码失败')

  for (const file of [OUT_MP4, OUT_GIF]) {
    console.log(`${path.relative(ROOT, file)}  ${(statSync(file).size / 1024 / 1024).toFixed(2)} MB`)
  }
} catch (error) {
  console.error('录制失败：', error)
  if (ffmpegLog) console.error(ffmpegLog.split('\n').slice(-12).join('\n'))
} finally {
  try {
    await app.close()
  } catch {
    /* ignore */
  }
  cleanup()
}

if (!existsSync(OUT_MP4)) exitCode = 1
process.exit(exitCode)
