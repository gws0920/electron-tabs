'use strict'
/**
 * electron-tabs · 最小 Electron 示例 —— preload
 *
 * 真实使用仓库的构建产物：require('../../dist/electron/preload.cjs') 的 exposeTabsBridge。
 * 渲染进程拿到的是白名单 bridge（window.electronTabs），**拿不到 ipcRenderer 本体**。
 */

const { contextBridge, ipcRenderer } = require('electron')
const { exposeTabsBridge, TABS_BRIDGE_CHANNELS } = require('../../dist/electron/preload.cjs')

/* 库提供的桥接：tearOff / reportState / requestState / on（只放行主进程 → 渲染进程的白名单通道） */
exposeTabsBridge()

/* 宿主自己的一个小通道：主进程把「被关闭窗口的标签」交还给主窗口。
   库只负责 tear-off（开新窗口），「关窗后标签交还」由宿主决定怎么做。 */
const HOST_RETURN_CHANNEL = 'example:tabs-returned'

contextBridge.exposeInMainWorld('exampleHost', {
  /** 宿主平台：macOS 上红绿灯由系统绘制，标题栏只要留出位置；其它平台示例里画占位圆点 */
  platform: process.platform,
  /** 主进程 → 渲染进程的恢复通道名（库的白名单通道，宿主不用硬编码） */
  restoreChannel: TABS_BRIDGE_CHANNELS.restore,
  /** 订阅「标签交还」；listener 只收到 payload 的 JSON 副本，返回取消订阅函数 */
  onTabsReturned(listener) {
    if (typeof listener !== 'function') throw new TypeError('onTabsReturned(listener) 需要函数')
    const wrapper = (_event, payload) => {
      let copy = null
      try {
        copy = JSON.parse(JSON.stringify(payload))
      } catch {
        return
      }
      listener(copy)
    }
    ipcRenderer.on(HOST_RETURN_CHANNEL, wrapper)
    return () => ipcRenderer.removeListener(HOST_RETURN_CHANNEL, wrapper)
  },
})
