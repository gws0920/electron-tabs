'use strict'
/**
 * electron-tabs · 最小 Electron 示例 —— 主进程
 *
 * 真实使用仓库的构建产物：
 *   - 主进程：require('../../dist/electron/main.cjs') 的 createTabsWindowManager
 *   - preload：require('../../dist/electron/preload.cjs') 的 exposeTabsBridge
 *
 * 安全基线：contextIsolation: true、不开 nodeIntegration、渲染进程只能通过
 * 白名单 bridge（window.electronTabs）跟主进程说话。
 *
 * 关于本地静态服务：库只提供 ESM 产物（dist/define.js / dist/index.js），
 * file:// 下 Chromium 会用 CORS 拦掉 <script type="module">，所以这里起一个
 * 只监听 127.0.0.1、只读仓库目录的极简静态服务，渲染进程仍然用相对路径
 * `../../dist/*` 引用库产物（与 examples/demo 的接法一致）。
 */

const { app, BrowserWindow, screen } = require('electron')
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')

const { createTabsWindowManager } = require('../../dist/electron/main.cjs')

/* ------------------------------------------------------------------ */
/* 常量                                                                */
/* ------------------------------------------------------------------ */

/** 仓库根（examples/electron → ../..） */
const ROOT = path.resolve(__dirname, '..', '..')
/** 渲染进程入口（相对仓库根） */
const PAGE = '/examples/electron/index.html'
const PRELOAD = path.join(__dirname, 'preload.cjs')
/** 宿主自己的通道：被关闭的窗口把标签交还给主窗口（库只管 tear-off，不管交还） */
const HOST_RETURN_CHANNEL = 'example:tabs-returned'

const MAIN_BOUNDS = { x: 60, y: 48, width: 1040, height: 720 }
const TEAR_OFF_SIZE = { width: 560, height: 420 }

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}

/* ------------------------------------------------------------------ */
/* 静态服务（仅本机回环）                                              */
/* ------------------------------------------------------------------ */

function startStaticServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const rel = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '')
      const file = path.resolve(ROOT, rel)
      // 只允许读仓库目录内的文件
      if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
        res.writeHead(403).end('forbidden')
        return
      }
      const body = await fs.promises.readFile(file)
      res.writeHead(200, {
        'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      })
      res.end(body)
    } catch {
      res.writeHead(404).end('not found')
    }
  })
  return new Promise((done) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      done({ server, baseUrl: `http://127.0.0.1:${port}` })
    })
  })
}

/* ------------------------------------------------------------------ */
/* 窗口                                                                */
/* ------------------------------------------------------------------ */

let baseUrl = ''

/** 统一的窗口工厂：主窗口与 tear-off 新窗口走同一套 webPreferences */
function createAppWindow({ x, y, width, height } = {}) {
  const win = new BrowserWindow({
    width,
    height,
    x,
    y,
    minWidth: 520,
    minHeight: 360,
    show: false,
    backgroundColor: '#dde1e9',
    title: '示例工作台',
    // 标签条可以跟系统窗口控制器排在同一行（macOS 再配 trafficLightPosition）
    titleBarStyle: 'hidden',
    // 标签条高 = --et-strip-height(34) + 2 × --et-strip-padding(6) = 46，
    // 红绿灯 12px，y = (46 - 12) / 2 让它在标签条那一行里垂直居中
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 14, y: 17 } } : {}),
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      // preload 需要 require 仓库里的 dist/electron/preload.cjs（沙箱 preload 不能 require 相对路径）
      sandbox: false,
    },
  })
  win.once('ready-to-show', () => win.show())
  win.loadURL(baseUrl + PAGE)
  return win
}

/** tear-off 新窗口：跟着落点走，但别飞出屏幕 */
function createTearOffWindow({ tab, tabId, x, y, fromWindowId }) {
  const source = fromWindowId != null ? BrowserWindow.fromId(fromWindowId) : null
  const from = source && !source.isDestroyed() ? source.getBounds() : { x: 0, y: 0 }
  const { width, height } = TEAR_OFF_SIZE

  // payload 里的 x / y 是发起窗口的客户区坐标，换算成屏幕坐标
  let left = Math.round(from.x + x - 90)
  let top = Math.round(from.y + y - 24)
  const area = screen.getDisplayNearestPoint({ x: left, y: top }).workArea
  left = Math.min(Math.max(left, area.x), Math.max(area.x, area.x + area.width - width))
  top = Math.min(Math.max(top, area.y), Math.max(area.y, area.y + area.height - height))

  const win = createAppWindow({ x: left, y: top, width, height })
  console.log(`[example] tear-off → 新窗口 #${win.id}（标签 ${tabId}「${tab.title}」）@ ${left},${top}`)
  return win
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

let mainWindow = null
let mainWindowId = null

app.whenReady().then(async () => {
  const { server, baseUrl: url } = await startStaticServer()
  baseUrl = url
  app.on('quit', () => server.close())

  const tabsManager = createTabsWindowManager({
    /* tear-off：主进程真的新建 BrowserWindow，新窗口接管该标签 */
    createWindow: (ctx) => createTearOffWindow(ctx),

    onWindowCreated: ({ windowId, tab }) => {
      console.log(`[example] 窗口已注册 #${windowId}${tab ? `（待接管：${tab.id}）` : ''}`)
    },

    /* 窗口关闭：把该窗口的标签交还给主窗口 */
    onWindowClosed: ({ windowId, tabs }) => {
      console.log(`[example] 窗口 #${windowId} 已关闭，交还 ${tabs.length} 个标签`)
      if (windowId === mainWindowId) return
      const target = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
      if (!target || tabs.length === 0) return
      target.webContents.send(HOST_RETURN_CHANNEL, tabs)
    },

    onTearOff: (info) => {
      if (!info.ok) console.error('[example] tear-off 失败：', info.error)
    },

    onError: (error) => console.error('[example] tabs 窗口管理器异常：', error),
  })

  mainWindow = createAppWindow(MAIN_BOUNDS)
  mainWindowId = mainWindow.id
  const registered = tabsManager.registerWindow(mainWindow)
  if (!registered.ok) console.error('[example] 主窗口注册失败：', registered.error)

  mainWindow.on('closed', () => {
    mainWindow = null
    mainWindowId = null
  })

  // 仅供自动化验收（verify.mjs）检查主进程状态；不参与任何业务逻辑
  globalThis.__example = {
    tabsManager,
    getMainWindowId: () => mainWindowId,
    windowCount: () => BrowserWindow.getAllWindows().length,
  }
})

app.on('window-all-closed', () => {
  tabsCleanup()
  if (process.platform !== 'darwin') app.quit()
})

function tabsCleanup() {
  try {
    globalThis.__example?.tabsManager.dispose()
  } catch {
    /* ignore */
  }
}

// 单实例：重复启动时聚焦已有窗口
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
}
