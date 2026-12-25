#!/usr/bin/env node
/**
 * electron-tabs · Electron 示例验收脚本（可复跑）
 *
 *   node examples/electron/verify.mjs          # 无 DISPLAY 时自动套一层 xvfb-run
 *   xvfb-run -a -s "-screen 0 1440x900x24" node examples/electron/verify.mjs
 *
 * 用仓库根已装好的 playwright 的 `_electron` 真实启动 examples/electron，
 * 逐项断言并打印 PASS / FAIL；有失败项时退出码为 1。
 *
 * 环境变量：
 *   ET_VERIFY_SHOTS  传目录则顺手把关键帧截图存下来
 */

import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const SHOTS = process.env.ET_VERIFY_SHOTS ? path.resolve(process.env.ET_VERIFY_SHOTS) : null

/* ---------- 没有显示环境时自动套 xvfb-run ---------- */
if (!process.env.DISPLAY && !process.env.ET_VERIFY_REEXEC) {
  const child = spawn(
    'xvfb-run',
    ['-a', '-s', '-screen 0 1440x900x24', process.execPath, fileURLToPath(import.meta.url)],
    { stdio: 'inherit', env: { ...process.env, ET_VERIFY_REEXEC: '1' } },
  )
  child.on('error', (error) => {
    console.error('无法启动 xvfb-run：', error.message)
    process.exit(1)
  })
  child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)))
  // 交给子进程，本进程不再往下跑
  await new Promise(() => {})
}

/* ---------- 工具 ---------- */

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok) })
  const suffix = detail === '' ? '' : ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${suffix}`)
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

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
    return {
      rev: s.rev,
      layout: s.layout,
      panes,
      order: s.order,
      total: Object.keys(s.tabs).length,
      titles: Object.fromEntries(Object.values(s.tabs).map((t) => [t.id, t.title])),
      urls: Object.fromEntries(Object.values(s.tabs).map((t) => [t.id, t.url])),
    }
  })

/** 当前焦点面板里激活的那个标签 */
const activeTabId = (page) =>
  page.evaluate(() => {
    const s = window.__tabs.store.getSnapshot()
    const walk = (n) => (n.type === 'pane' ? (n.id === s.activePaneId ? n : null) : walk(n.a) ?? walk(n.b))
    return walk(s.root)?.activeId ?? null
  })

const tabIdByUrl = (page, url) =>
  page.evaluate((u) => Object.values(window.__tabs.store.getSnapshot().tabs).find((t) => t.url === u)?.id ?? null, url)

const rectOf = (page, selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2, right: r.right, bottom: r.bottom }
  }, selector)

/**
 * 拖拽**起点**：先把标签滚进标签条的可见区再取中心。
 * 窄面板里标签条会横向滚动，标签可能有一半在滚动容器外 —— 直接取中心会点到别的元素上，拖拽根本不会开始。
 */
const dragPointOf = (page, selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const r = el.getBoundingClientRect()
    const strip = el.closest('.et-tabs')?.getBoundingClientRect()
    const cx = strip ? Math.min(Math.max(r.x + r.width / 2, strip.x + 6), strip.right - 6) : r.x + r.width / 2
    const cy = r.y + r.height / 2
    return { x: cx, y: cy, cx, cy }
  }, selector)

async function drag(page, from, to, { steps = 16, pause = 12, hold = 120, after = 320 } = {}) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await sleep(60)
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps)
    await sleep(pause)
  }
  await sleep(hold)
  await page.mouse.up()
  await sleep(after)
}

async function waitFor(fn, { timeout = 6000, interval = 100 } = {}) {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = await fn()
    if (value) return value
    if (Date.now() > deadline) return value
    await sleep(interval)
  }
}

/* ---------- 启动 ---------- */

const electronPath = require('electron') // examples/electron/node_modules/electron → 二进制路径
console.log(`electron: ${electronPath}`)

const problems = []
const attach = (page, label) => {
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`[${label} console] ${m.text()}`)
  })
  page.on('pageerror', (e) => problems.push(`[${label} pageerror] ${e.message}`))
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [HERE],
  cwd: HERE,
})
app.process().stdout?.on('data', (buf) => {
  for (const line of String(buf).split('\n')) if (line.startsWith('[example]')) console.log(`  main › ${line}`)
})
app.on('window', (page) => attach(page, `win${app.windows().length}`))

let exitCode = 1
try {
  const page = app.windows()[0] ?? (await app.firstWindow())
  attach(page, 'win1')
  await page.waitForSelector('.et-tab', { timeout: 20000 })
  await sleep(500)
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })

  const main = () => app.evaluate(({ BrowserWindow }) => ({
    windows: BrowserWindow.getAllWindows().map((w) => w.id),
    managed: globalThis.__example.tabsManager.getWindowIds(),
    mainId: globalThis.__example.getMainWindowId(),
    state: globalThis.__example.tabsManager.getState(globalThis.__example.getMainWindowId()),
  }))

  /* ---------- 1. 初始渲染 ---------- */
  const s0 = await snap(page)
  check('初始渲染 5 个标签 / 1 个面板', s0.total === 5 && s0.panes.length === 1, {
    total: s0.total,
    panes: s0.panes.map((p) => p.tabs),
  })
  const page1 = await page.evaluate(() => {
    const node = document.querySelector('.et-content:not([hidden]) .page')
    return node
      ? {
          title: node.querySelector('.page-head h3')?.textContent?.trim(),
          actions: node.querySelectorAll('.page-actions [data-act]').length,
          tiles: node.querySelectorAll('[data-goto]').length,
        }
      : null
  })
  check(
    '内容区由宿主渲染（et-content → .page，演示按钮都在页面里）',
    !!page1 && page1.title === '首页' && page1.actions === 5 && page1.tiles === 5,
    page1,
  )
  check(
    '标签条由库渲染（.et-tab / .et-newtab / .et-close / 固定标签的 .et-pin）',
    (await page.locator('#tabs .et-tab').count()) === 5 &&
      (await page.locator('#tabs .et-newtab').count()) === 1 &&
      (await page.locator('#tabs .et-tab .et-close').count()) === 5 &&
      (await page.locator('#tabs .et-tab[data-pinned="true"] .et-pin').count()) === 1,
  )

  const titles = await page.evaluate(() =>
    [...document.querySelectorAll('#tabs .et-tab')].map((tab) => {
      const title = tab.querySelector('.et-tab-title')
      const style = getComputedStyle(title)
      return {
        tab: tab.getAttribute('data-tab'),
        text: title.textContent,
        overflow: title.scrollWidth > title.clientWidth + 1,
        truncated: title.getAttribute('data-truncated'),
        mask: style.maskImage,
        paddingLeft: getComputedStyle(tab).paddingInlineStart,
        width: Math.round(tab.getBoundingClientRect().width),
      }
    }),
  )
  check(
    '标题不被遮挡：没溢出的标题不带渐隐 mask（溢出的才带 data-truncated）',
    titles.every((t) => t.overflow === (t.truncated === 'true')) &&
      titles.every((t) => t.overflow || t.mask === 'none'),
    titles,
  )
  check(
    'TabItem 已加宽（左右内边距 10px、最小宽 56px）',
    titles.every((t) => t.paddingLeft === '10px' && t.width >= 56),
    titles.map((t) => ({ tab: t.tab, padding: t.paddingLeft, width: t.width })),
  )
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'verify-01-initial.png') })

  /* ---------- 2. 标题栏（红绿灯 + 应用名）与标签条同一行 ---------- */
  const titlebar = await page.evaluate(() => {
    const bar = document.getElementById('titlebar')
    const r = bar.getBoundingClientRect()
    const strip = document.querySelector('#tabs .et-strip.titlebar-strip')
    const firstTab = document.querySelector('#tabs .et-tab').getBoundingClientRect()
    return {
      name: bar.querySelector('.app-name')?.textContent?.trim(),
      bar: { x: r.x, y: r.y, w: r.width, h: r.height },
      marked: !!strip,
      firstTab: { x: firstTab.x, y: firstTab.y, h: firstTab.height },
      layout: document.body.dataset.layout,
      position: getComputedStyle(bar).position,
    }
  })
  check(
    '标题栏与标签条同一行（标题栏压在标签条上，标签从标题栏右侧开始）',
    titlebar.layout === 'top' &&
      titlebar.position === 'absolute' &&
      titlebar.marked &&
      titlebar.firstTab.x >= titlebar.bar.w - 1 &&
      titlebar.firstTab.y >= titlebar.bar.y &&
      titlebar.firstTab.y + titlebar.firstTab.h <= titlebar.bar.y + titlebar.bar.h + 1 &&
      titlebar.name === '示例工作台',
    titlebar,
  )

  /* ---------- 3. 拖拽排序 ---------- */
  const from1 = await dragPointOf(page, '#tabs .et-tab[data-tab="t4"]')
  const to1 = await rectOf(page, '#tabs .et-tab[data-tab="t2"]')
  await drag(page, { x: from1.cx, y: from1.cy }, { x: to1.x + 4, y: to1.cy })
  const s1 = await snap(page)
  const order1 = s1.panes[0].tabs
  check('拖拽排序生效（t4 移到 t2 之前）', order1.indexOf('t4') < order1.indexOf('t2'), order1)

  /* ---------- 4. 比例命中带：离边缘 80px 也能分屏 ---------- */
  const content1 = await rectOf(page, '.et-content:not([hidden])')
  const t3 = await dragPointOf(page, '#tabs .et-tab[data-tab="t3"]')
  await drag(page, { x: t3.cx, y: t3.cy }, { x: content1.right - 80, y: content1.cy })
  const s2 = await snap(page)
  check('离内容区右边缘 80px 松手 → 左右分屏（命中带按比例，不是固定 28px）', s2.panes.length === 2, {
    panes: s2.panes.map((p) => p.tabs),
  })
  check('分屏后标签未丢失', s2.total === 5, s2.total)
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'verify-02-split.png') })

  /* ---------- 5. 拖到另一个面板中间 → 标签并入那个面板 ---------- */
  const paneA = s2.panes[0].id
  const paneB = s2.panes[1].id
  const contentB = await rectOf(page, `.et-content[data-pane="${paneB}"]:not([hidden])`)
  const t5 = await dragPointOf(page, '#tabs .et-tab[data-tab="t5"]')
  await drag(page, { x: t5.cx, y: t5.cy }, { x: contentB.cx, y: contentB.cy })
  const s3 = await snap(page)
  const paneA3 = s3.panes.find((p) => p.id === paneA)
  const paneB3 = s3.panes.find((p) => p.id === paneB)
  check(
    '拖到另一个面板中间 → 标签并入该面板（面板数不变）',
    s3.panes.length === 2 && paneB3.tabs.includes('t5') && !paneA3.tabs.includes('t5'),
    s3.panes.map((p) => p.tabs),
  )

  /* ---------- 6. 拖到自己的面板中间 → 不动 ---------- */
  const contentA = await rectOf(page, `.et-content[data-pane="${paneA}"]:not([hidden])`)
  const t2 = await dragPointOf(page, '#tabs .et-tab[data-tab="t2"]')
  await drag(page, { x: t2.cx, y: t2.cy }, { x: contentA.cx, y: contentA.cy })
  const s4 = await snap(page)
  check(
    '拖到自己的面板中间 → 不做任何事（不误触发分屏 / 排序）',
    JSON.stringify(s4.panes.map((p) => p.tabs)) === JSON.stringify(s3.panes.map((p) => p.tabs)) &&
      s4.order.join() === s3.order.join(),
    s4.panes.map((p) => p.tabs),
  )

  /* ---------- 7. 拖拽护盾：越过阈值才出现，Esc 取消后消失 ---------- */
  const sh = await dragPointOf(page, '#tabs .et-tab[data-tab="t2"]')
  await page.mouse.move(sh.cx, sh.cy)
  await page.mouse.down()
  await sleep(60)
  await page.mouse.move(sh.cx + 2, sh.cy) // 低于阈值（4px）
  await sleep(60)
  const shieldBefore = await page.evaluate(() => document.querySelectorAll('body > .et-drag-shield').length)
  await page.mouse.move(sh.cx + 40, sh.cy + 6) // 越过阈值
  await sleep(80)
  const shieldDuring = await page.evaluate(() => ({
    shield: document.querySelectorAll('body > .et-drag-shield').length,
    ghost: document.querySelectorAll('body > .et-ghost').length,
  }))
  await page.keyboard.press('Escape')
  await sleep(80)
  const shieldAfterCancel = await page.evaluate(() => document.querySelectorAll('body > .et-drag-shield').length)
  await page.mouse.up()
  await sleep(200)
  const s5 = await snap(page)
  check(
    '拖拽护盾：越过阈值才挂上，Esc 取消后移除，状态不变',
    shieldBefore === 0 && shieldDuring.shield === 1 && shieldDuring.ghost === 1 && shieldAfterCancel === 0 &&
      s5.order.join() === s4.order.join(),
    { shieldBefore, shieldDuring, shieldAfterCancel },
  )

  /* ---------- 8. 嵌套分屏（先左右再上下） ---------- */
  const contentB2 = await rectOf(page, `.et-content[data-pane="${paneB}"]:not([hidden])`)
  const t4 = await dragPointOf(page, '#tabs .et-tab[data-tab="t4"]')
  await drag(page, { x: t4.cx, y: t4.cy }, { x: contentB2.cx, y: contentB2.bottom - 8 })
  const s6 = await snap(page)
  check('嵌套分屏（左右 + 上下）后仍是 5 个标签', s6.panes.length === 3 && s6.total === 5, {
    panes: s6.panes.map((p) => p.tabs),
    total: s6.total,
  })
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'verify-03-nested.png') })

  /* ---------- 9. 源面板只剩一个标签 → 落到别的面板边缘是「移动」而不是分屏 ---------- */
  const single = s6.panes.find((p) => p.tabs.length === 1)
  const movingId = single.tabs[0]
  const movingRect = await dragPointOf(page, `#tabs .et-tab[data-tab="${movingId}"]`)
  const contentA2 = await rectOf(page, `.et-content[data-pane="${paneA}"]:not([hidden])`)
  await drag(page, { x: movingRect.cx, y: movingRect.cy }, { x: contentA2.right - 8, y: contentA2.cy })
  const s7 = await snap(page)
  const paneA7 = s7.panes.find((p) => p.id === paneA)
  check(
    '源面板只剩一个标签时拖到别的面板边缘 → 标签并入（不会分出空面板）',
    s7.panes.length === 2 && !!paneA7 && paneA7.tabs.includes(movingId) && s7.total === 5,
    s7.panes.map((p) => p.tabs),
  )

  /* ---------- 10. 标签状态（按钮在页面里，作用对象是页面所属标签） ---------- */
  await page.click('#tabs .et-tab[data-tab="t2"]')
  await sleep(200)
  const target = 't2'
  const actSel = (act) => `.et-content[data-tab="${target}"] [data-act="${act}"]`

  await page.click(actSel('loading'))
  await sleep(120)
  const loading = await page.evaluate((id) => {
    const tab = document.querySelector(`#tabs .et-tab[data-tab="${id}"]`)
    const button = document.querySelector(`.et-content[data-tab="${id}"] [data-act="loading"]`)
    return {
      attr: tab?.getAttribute('data-loading'),
      spinner: !!tab?.querySelector('.et-spinner'),
      pressed: button?.getAttribute('aria-pressed'),
    }
  }, target)
  check('页面按钮「加载中」→ 标签转圈（按钮状态同步）', loading.attr === 'true' && loading.spinner && loading.pressed === 'true', loading)

  await page.click(actSel('progress'))
  await sleep(120)
  const progress = await page.evaluate((id) => {
    const bar = document.querySelector(`#tabs .et-tab[data-tab="${id}"] .et-progress`)
    return bar ? bar.style.getPropertyValue('--et-progress') : null
  }, target)
  check('页面按钮「进度条」→ .et-progress 宽度由 --et-progress 驱动', progress === '.2', progress)

  await page.click(actSel('badge'))
  await sleep(120)
  const badge = await page.evaluate((id) => {
    const node = document.querySelector(`#tabs .et-tab[data-tab="${id}"] .et-badge`)
    return node ? { type: node.getAttribute('data-type'), text: node.textContent } : null
  }, target)
  check('页面按钮「提醒」→ .et-badge[data-type=count]', badge?.type === 'count' && badge.text === '1', badge)

  await page.click(actSel('badge'))
  await page.click(actSel('badge'))
  await page.click(actSel('badge'))
  await sleep(120)
  const dot = await page.evaluate((id) => {
    const node = document.querySelector(`#tabs .et-tab[data-tab="${id}"] .et-badge`)
    return node ? { type: node.getAttribute('data-type'), text: node.textContent } : null
  }, target)
  check('继续点「提醒」→ 变成红点 .et-badge[data-type=dot]', dot?.type === 'dot' && dot.text === '', dot)

  await page.click(actSel('pin'))
  await sleep(150)
  const pinned = await page.evaluate((id) => {
    const tab = document.querySelector(`#tabs .et-tab[data-tab="${id}"]`)
    const title = tab?.querySelector('.et-tab-title')
    const pin = tab?.querySelector('.et-pin')
    const close = tab?.querySelector('.et-close')
    const kids = [...(tab?.children ?? [])]
    return {
      attr: tab?.getAttribute('data-pinned'),
      titleVisible: !!title && title.hidden === false && getComputedStyle(title).display !== 'none',
      title: title?.textContent,
      pin: !!pin,
      pinAfterTitle: !!title && !!pin && kids.indexOf(title) < kids.indexOf(pin),
      pinDisplay: pin ? getComputedStyle(pin).display : null,
      close: !!close,
      closeDisplay: close ? getComputedStyle(close).display : null,
    }
  }, target)
  check(
    '页面按钮「固定」→ 保留标题 + 右侧图钉，关闭按钮先隐藏',
    pinned.attr === 'true' &&
      pinned.titleVisible &&
      pinned.pin &&
      pinned.pinAfterTitle &&
      pinned.pinDisplay === 'flex' &&
      pinned.close &&
      pinned.closeDisplay === 'none',
    pinned,
  )

  await page.hover(`#tabs .et-tab[data-tab="${target}"]`)
  await sleep(180)
  const hovered = await page.evaluate((id) => {
    const tab = document.querySelector(`#tabs .et-tab[data-tab="${id}"]`)
    const pin = tab?.querySelector('.et-pin')
    const close = tab?.querySelector('.et-close')
    return {
      pinDisplay: pin ? getComputedStyle(pin).display : null,
      closeDisplay: close ? getComputedStyle(close).display : null,
    }
  }, target)
  check(
    'hover 固定标签 → 图钉换成 ×（关闭按钮）',
    hovered.pinDisplay === 'none' && hovered.closeDisplay === 'flex',
    hovered,
  )

  await page.click(actSel('pin')) // 取消固定，恢复原状
  await sleep(120)
  await page.click(actSel('loading')) // 关掉 loading
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'verify-04-states.png') })

  /* ---------- 11. goto 已打开则复用 ---------- */
  const before11 = await snap(page)
  await page.click('#tabs .et-tab[data-tab="t1"]') // 首页（快捷入口在首页的卡片里）
  await sleep(200)
  await page.locator('.et-content[data-tab="t1"] [data-goto="/settings"]').click()
  await sleep(200)
  const after11 = await snap(page)
  const activeAfterGoto = await activeTabId(page)
  check(
    '页面内 goto：已打开则复用（标签数不变并切换过去）',
    after11.total === before11.total && after11.titles[activeAfterGoto] === '设置',
    { total: after11.total, active: activeAfterGoto, title: after11.titles[activeAfterGoto] },
  )

  /* ---------- 12. 布局 / 主题 / 动效（设置页里的开关） ---------- */
  const settingsId = (await tabIdByUrl(page, '/settings')) ?? activeAfterGoto
  const setSel = (key, value) => `.et-content[data-tab="${settingsId}"] [data-set="${key}"][data-v="${value}"]`

  await page.click(setSel('layout', 'side'))
  await sleep(300)
  const sideLayout = await page.evaluate((id) => ({
    root: document.querySelector('#tabs .et-root')?.getAttribute('data-layout'),
    store: window.__tabs.store.getSnapshot().layout,
    body: document.body.dataset.layout,
    titlebar: getComputedStyle(document.getElementById('titlebar')).position,
    marked: !!document.querySelector('#tabs .et-strip.titlebar-strip'),
    pressed: document.querySelector(`.et-content[data-tab="${id}"] [data-set="layout"][data-v="side"]`)?.getAttribute('aria-pressed'),
  }), settingsId)
  check(
    '设置页切换为左侧布局（标题栏变成独立一行，不再压在标签条上）',
    sideLayout.root === 'side' && sideLayout.store === 'side' && sideLayout.body === 'side' &&
      sideLayout.titlebar === 'relative' && !sideLayout.marked && sideLayout.pressed === 'true',
    sideLayout,
  )
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'verify-05-side.png') })

  await page.click(setSel('layout', 'top'))
  await sleep(300)
  const topLayout = await page.evaluate(() => ({
    root: document.querySelector('#tabs .et-root')?.getAttribute('data-layout'),
    body: document.body.dataset.layout,
    marked: !!document.querySelector('#tabs .et-strip.titlebar-strip'),
  }))
  check('切回顶部布局（标题栏重新与标签条同一行）', topLayout.root === 'top' && topLayout.body === 'top' && topLayout.marked, topLayout)

  const bgLight = await page.evaluate(() =>
    getComputedStyle(document.querySelector('.et-content:not([hidden])')).backgroundColor,
  )
  await page.click(setSel('theme', 'dark'))
  await sleep(300)
  const dark = await page.evaluate(() => ({
    html: document.documentElement.dataset.theme,
    el: document.getElementById('tabs').getAttribute('data-theme'),
    bg: getComputedStyle(document.querySelector('.et-content:not([hidden])')).backgroundColor,
  }))
  check('设置页切换深色主题（内容区背景变化）', dark.html === 'dark' && dark.el === 'dark' && dark.bg !== bgLight, {
    light: bgLight,
    dark: dark.bg,
  })
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'verify-06-dark.png') })
  await page.click(setSel('theme', 'light'))
  await sleep(200)

  await page.click(setSel('animate', 'off'))
  await sleep(150)
  const animateOff = await page.evaluate(() => document.getElementById('tabs').getAttribute('animate'))
  await page.click(setSel('animate', 'on'))
  await sleep(150)
  const animateOn = await page.evaluate(() => document.getElementById('tabs').getAttribute('animate'))
  check('设置页开关动效（animate 属性跟着变）', animateOff === 'false' && animateOn === null, { animateOff, animateOn })

  /* ---------- 13. 快捷键 ---------- */
  const before13 = await snap(page)
  await page.keyboard.press('Control+t')
  await sleep(200)
  const afterT = await snap(page)
  check('Ctrl+T 新建标签', afterT.total === before13.total + 1, { before: before13.total, after: afterT.total })

  await page.keyboard.press('Control+w')
  await sleep(200)
  const afterW = await snap(page)
  check('Ctrl+W 关闭当前标签', afterW.total === before13.total, { before: before13.total, after: afterW.total })

  await page.keyboard.press('Control+2')
  await sleep(200)
  const active13 = await activeTabId(page)
  const order13 = (await snap(page)).order
  check('Ctrl+2 切到第 2 个标签', active13 === order13[1], { active: active13, second: order13[1] })

  /* ---------- 14. 主进程已保存主窗口快照 ---------- */
  const mainBefore = await main()
  check(
    '主进程保存了主窗口上报的快照（reportState 生效）',
    !!mainBefore.state && Object.keys(mainBefore.state.tabs).length === order13.length,
    { windows: mainBefore.windows, managed: mainBefore.managed, rev: mainBefore.state?.rev },
  )

  /* ---------- 15. 拖出窗口 → 主进程新建 BrowserWindow ---------- */
  const victimId = order13[order13.length - 1]
  const victimTitle = (await snap(page)).titles[victimId]
  const victimRect = await dragPointOf(page, `#tabs .et-tab[data-tab="${victimId}"]`)
  const viewport = page.viewportSize() ?? (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })))
  const newWindowPromise = app.waitForEvent('window', { timeout: 15000 })
  // 拖到窗口外面（客户区坐标超出视口）
  await drag(
    page,
    { x: victimRect.cx, y: victimRect.cy },
    { x: viewport.width + 120, y: Math.max(120, victimRect.cy) },
    { steps: 18, after: 200 },
  )
  const win2 = await newWindowPromise.catch(() => null)
  await sleep(600)
  const mainAfterTear = await main()
  const sAfterTear = await snap(page)
  check('拖出窗口：主进程真的新建了 BrowserWindow', mainAfterTear.windows.length === 2 && !!win2, {
    windows: mainAfterTear.windows,
    managed: mainAfterTear.managed,
  })
  check('拖出窗口：主窗口移除了该标签（detach，不发 tab-close）', !sAfterTear.order.includes(victimId) && sAfterTear.total === order13.length - 1, {
    total: sAfterTear.total,
  })

  if (win2) {
    await win2.waitForSelector('.et-tab', { timeout: 10000 })
    const win2State = await snap(win2)
    const win2Page = await win2.evaluate(() => {
      const node = document.querySelector('.et-content:not([hidden]) .page')
      return node ? node.querySelector('.page-head h3')?.textContent?.trim() : null
    })
    check(
      '新窗口里有该标签（id / 标题一致，内容区已渲染）',
      win2State.total === 1 && win2State.order[0] === victimId && win2State.titles[victimId] === victimTitle && !!win2Page,
      { id: win2State.order[0], title: win2State.titles[victimId], page: win2Page },
    )
    const mainAfterAdopt = await app.evaluate(() => {
      const ids = globalThis.__example.tabsManager.getWindowIds()
      return ids.map((id) => ({ id, pending: globalThis.__example.tabsManager.getPendingTabs(id).length }))
    })
    check('主进程 pending 移交完成（渲染进程接管后清空）', mainAfterAdopt.every((w) => w.pending === 0), mainAfterAdopt)
    if (SHOTS) await win2.screenshot({ path: path.join(SHOTS, 'verify-07-tearoff.png') })

    /* ---------- 16. 关闭新窗口 → 标签交还主窗口 ---------- */
    const win2Id = mainAfterTear.windows.find((id) => id !== mainAfterTear.mainId)
    await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.close(), win2Id)
    const returned = await waitFor(async () => {
      const s = await snap(page)
      return s.order.includes(victimId) ? s : null
    })
    check('关闭新窗口后标签交还主窗口', !!returned && returned.titles[victimId] === victimTitle, {
      total: returned?.total,
      id: victimId,
      title: returned?.titles[victimId],
    })
    const mainAfterClose = await main()
    check('主进程只剩一个窗口', mainAfterClose.windows.length === 1, mainAfterClose.windows)
  } else {
    check('新窗口里有该标签（id / 标题一致，内容区已渲染）', false, '没有等到第二个窗口')
    check('主进程 pending 移交完成（渲染进程接管后清空）', false, '没有等到第二个窗口')
    check('关闭新窗口后标签交还主窗口', false, '没有第二个窗口可关')
    check('主进程只剩一个窗口', false, '没有第二个窗口可关')
  }

  /* ---------- 17. 控制台 ---------- */
  check('控制台无报错（含所有窗口）', problems.length === 0, problems.slice(0, 6))

  const failed = results.filter((r) => !r.ok)
  console.log(`\n== ${results.length - failed.length}/${results.length} 通过 ==`)
  exitCode = failed.length ? 1 : 0
} catch (error) {
  console.error('验收脚本异常：', error)
  exitCode = 1
} finally {
  try {
    await app.close()
  } catch {
    /* ignore */
  }
}

process.exit(exitCode)
