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
    }
  })

const rectOf = (page, selector) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 }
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
    return node ? { h3: node.querySelector('h3')?.textContent?.trim(), links: node.querySelectorAll('[data-goto]').length } : null
  })
  check('内容区由宿主渲染（et-content → .page）', !!page1 && page1.links === 5, page1)
  check(
    '标签条由库渲染（.et-tab / .et-newtab / .et-close）',
    (await page.locator('#tabs .et-tab').count()) === 5 &&
      (await page.locator('#tabs .et-newtab').count()) === 1 &&
      (await page.locator('#tabs .et-tab:not([data-pinned="true"]) .et-close').count()) === 4,
  )
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'verify-01-initial.png') })

  /* ---------- 2. 拖拽排序 ---------- */
  const from1 = await rectOf(page, '#tabs .et-tab[data-tab="t4"]')
  const to1 = await rectOf(page, '#tabs .et-tab[data-tab="t2"]')
  await drag(page, { x: from1.cx, y: from1.cy }, { x: to1.x + 4, y: to1.cy })
  const s1 = await snap(page)
  const order1 = s1.panes[0].tabs
  check('拖拽排序生效（t4 移到 t2 之前）', order1.indexOf('t4') < order1.indexOf('t2'), order1)

  /* ---------- 3. 拖到内容区边缘 → 分屏 ---------- */
  const content1 = await rectOf(page, '.et-content:not([hidden])')
  const t3 = await rectOf(page, '#tabs .et-tab[data-tab="t3"]')
  await drag(page, { x: t3.cx, y: t3.cy }, { x: content1.x + content1.w - 8, y: content1.cy })
  const s2 = await snap(page)
  check('拖到内容区右边缘 → 左右分屏', s2.panes.length === 2, s2.panes.map((p) => p.tabs))
  check('分屏后标签未丢失', s2.total === 5, s2.total)
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'verify-02-split.png') })

  /* ---------- 4. 嵌套分屏（先左右再上下） ---------- */
  const rightPane = s2.panes[1].id
  const rightContent = await rectOf(page, `.et-content[data-pane="${rightPane}"]:not([hidden])`)
  const movingId = s2.panes[0].tabs[s2.panes[0].tabs.length - 1]
  const movingRect = await rectOf(page, `#tabs .et-tab[data-tab="${movingId}"]`)
  await drag(
    page,
    { x: movingRect.cx, y: movingRect.cy },
    { x: rightContent.cx, y: rightContent.y + rightContent.h - 8 },
  )
  const s3 = await snap(page)
  check('嵌套分屏（左右 + 上下）后仍是 5 个标签', s3.panes.length === 3 && s3.total === 5, {
    panes: s3.panes.map((p) => p.tabs),
    total: s3.total,
  })
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'verify-03-nested.png') })

  /* ---------- 5. 标签状态 ---------- */
  const activeId = await page.evaluate(() => {
    const s = window.__tabs.store.getSnapshot()
    const walk = (n) => (n.type === 'pane' ? (n.id === s.activePaneId ? n : null) : walk(n.a) ?? walk(n.b))
    return walk(s.root)?.activeId ?? null
  })
  await page.click('#btn-loading')
  await sleep(120)
  const loading = await page.evaluate((id) => {
    const tab = document.querySelector(`#tabs .et-tab[data-tab="${id}"]`)
    return { attr: tab?.getAttribute('data-loading'), spinner: !!tab?.querySelector('.et-spinner') }
  }, activeId)
  check('loading → 标签出现转圈', loading.attr === 'true' && loading.spinner, loading)

  await page.click('#btn-progress')
  await sleep(120)
  const progress = await page.evaluate((id) => {
    const bar = document.querySelector(`#tabs .et-tab[data-tab="${id}"] .et-progress`)
    return bar ? bar.style.getPropertyValue('--et-progress') : null
  }, activeId)
  check('进度条 → .et-progress 宽度由 --et-progress 驱动', progress === '.2', progress)

  await page.click('#btn-badge')
  await sleep(120)
  const badge = await page.evaluate((id) => {
    const node = document.querySelector(`#tabs .et-tab[data-tab="${id}"] .et-badge`)
    return node ? { type: node.getAttribute('data-type'), text: node.textContent } : null
  }, activeId)
  check('数字提醒 → .et-badge[data-type=count]', badge?.type === 'count' && badge.text === '1', badge)

  await page.click('#btn-badge')
  await page.click('#btn-badge')
  await page.click('#btn-badge')
  await sleep(120)
  const dot = await page.evaluate((id) => {
    const node = document.querySelector(`#tabs .et-tab[data-tab="${id}"] .et-badge`)
    return node ? { type: node.getAttribute('data-type'), text: node.textContent } : null
  }, activeId)
  check('红点 → .et-badge[data-type=dot]', dot?.type === 'dot' && dot.text === '', dot)

  await page.click('#btn-pin')
  await sleep(150)
  const pinned = await page.evaluate((id) => {
    const tab = document.querySelector(`#tabs .et-tab[data-tab="${id}"]`)
    return {
      attr: tab?.getAttribute('data-pinned'),
      close: !!tab?.querySelector('.et-close'),
      titleHidden: tab?.querySelector('.et-tab-title')?.hidden === true,
    }
  }, activeId)
  check('固定 → data-pinned=true 且不再有关闭按钮', pinned.attr === 'true' && !pinned.close && pinned.titleHidden, pinned)
  await page.click('#btn-pin') // 取消固定，恢复原状
  await sleep(120)
  await page.click('#btn-loading') // 关掉 loading
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'verify-04-states.png') })

  /* ---------- 6. goto 已打开则复用 ---------- */
  const before6 = await snap(page)
  await page.locator('.et-content:not([hidden]) [data-goto="/settings"]').first().click()
  await sleep(200)
  const after6 = await snap(page)
  const activeAfterGoto = await page.evaluate(() => {
    const s = window.__tabs.store.getSnapshot()
    const walk = (n) => (n.type === 'pane' ? (n.id === s.activePaneId ? n : null) : walk(n.a) ?? walk(n.b))
    return walk(s.root)?.activeId ?? null
  })
  check(
    '页面内 goto：已打开则复用（标签数不变并切换过去）',
    after6.total === before6.total && after6.titles[activeAfterGoto] === '设置',
    { total: after6.total, active: activeAfterGoto, title: after6.titles[activeAfterGoto] },
  )

  /* ---------- 7. 布局切换 ---------- */
  await page.click('#seg-layout button[data-v="side"]')
  await sleep(250)
  const sideLayout = await page.evaluate(() => ({
    root: document.querySelector('#tabs .et-root')?.getAttribute('data-layout'),
    store: window.__tabs.store.getSnapshot().layout,
  }))
  check('切换为左侧布局', sideLayout.root === 'side' && sideLayout.store === 'side', sideLayout)
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'verify-05-side.png') })
  await page.click('#seg-layout button[data-v="top"]')
  await sleep(250)
  const topLayout = await page.evaluate(() => document.querySelector('#tabs .et-root')?.getAttribute('data-layout'))
  check('切回顶部布局', topLayout === 'top', topLayout)

  /* ---------- 8. 主题切换 ---------- */
  const bgLight = await page.evaluate(() =>
    getComputedStyle(document.querySelector('.et-content:not([hidden])')).backgroundColor,
  )
  await page.click('#seg-theme button[data-v="dark"]')
  await sleep(250)
  const dark = await page.evaluate(() => ({
    html: document.documentElement.dataset.theme,
    el: document.getElementById('tabs').getAttribute('data-theme'),
    bg: getComputedStyle(document.querySelector('.et-content:not([hidden])')).backgroundColor,
  }))
  check('切换深色主题（内容区背景变化）', dark.html === 'dark' && dark.el === 'dark' && dark.bg !== bgLight, {
    light: bgLight,
    dark: dark.bg,
  })
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'verify-06-dark.png') })
  await page.click('#seg-theme button[data-v="light"]')
  await sleep(200)

  /* ---------- 9. 快捷键 ---------- */
  const before9 = await snap(page)
  await page.keyboard.press('Control+t')
  await sleep(200)
  const afterT = await snap(page)
  check('Ctrl+T 新建标签', afterT.total === before9.total + 1, { before: before9.total, after: afterT.total })

  await page.keyboard.press('Control+w')
  await sleep(200)
  const afterW = await snap(page)
  check('Ctrl+W 关闭当前标签', afterW.total === before9.total, { before: before9.total, after: afterW.total })

  await page.keyboard.press('Control+2')
  await sleep(200)
  const active9 = await page.evaluate(() => {
    const s = window.__tabs.store.getSnapshot()
    const walk = (n) => (n.type === 'pane' ? (n.id === s.activePaneId ? n : null) : walk(n.a) ?? walk(n.b))
    return walk(s.root)?.activeId ?? null
  })
  const order9 = (await snap(page)).order
  check('Ctrl+2 切到第 2 个标签', active9 === order9[1], { active: active9, second: order9[1] })

  /* ---------- 10. 主进程已保存主窗口快照 ---------- */
  const mainBefore = await main()
  check(
    '主进程保存了主窗口上报的快照（reportState 生效）',
    !!mainBefore.state && Object.keys(mainBefore.state.tabs).length === order9.length,
    { windows: mainBefore.windows, managed: mainBefore.managed, rev: mainBefore.state?.rev },
  )

  /* ---------- 11. 拖出窗口 → 主进程新建 BrowserWindow ---------- */
  const victimId = order9[order9.length - 1]
  const victimTitle = (await snap(page)).titles[victimId]
  const victimRect = await rectOf(page, `#tabs .et-tab[data-tab="${victimId}"]`)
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
  check('拖出窗口：主窗口移除了该标签（detach，不发 tab-close）', !sAfterTear.order.includes(victimId) && sAfterTear.total === order9.length - 1, {
    total: sAfterTear.total,
  })

  let win2State = null
  if (win2) {
    await win2.waitForSelector('.et-tab', { timeout: 10000 })
    win2State = await snap(win2)
    const win2Page = await win2.evaluate(() => {
      const node = document.querySelector('.et-content:not([hidden]) .page')
      return node ? node.querySelector('h3')?.textContent?.trim() : null
    })
    check(
      '新窗口里有该标签（id / 标题一致，内容区已渲染）',
      win2State.total === 1 && win2State.order[0] === victimId && win2State.titles[victimId] === victimTitle && !!win2Page,
      { id: win2State.order[0], title: win2State.titles[victimId], page: win2Page },
    )
    const mainAfterAdopt = await app.evaluate(({ BrowserWindow }) => {
      const ids = globalThis.__example.tabsManager.getWindowIds()
      return ids.map((id) => ({ id, pending: globalThis.__example.tabsManager.getPendingTabs(id).length }))
    })
    check('主进程 pending 移交完成（渲染进程接管后清空）', mainAfterAdopt.every((w) => w.pending === 0), mainAfterAdopt)
    if (SHOTS) await win2.screenshot({ path: path.join(SHOTS, 'verify-07-tearoff.png') })
  } else {
    check('新窗口里有该标签（id / 标题一致，内容区已渲染）', false, '没有等到第二个窗口')
    check('主进程 pending 移交完成（渲染进程接管后清空）', false, '没有等到第二个窗口')
  }

  /* ---------- 12. 关闭新窗口 → 标签交还主窗口 ---------- */
  if (win2) {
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
    check('关闭新窗口后标签交还主窗口', false, '没有第二个窗口可关')
    check('主进程只剩一个窗口', false, '没有第二个窗口可关')
  }

  /* ---------- 13. 控制台 ---------- */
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
