/**
 * 副作用入口：注册 `<et-tabs>` 与 `<et-tab-bar>`。
 *
 *   import '@gws0920/electron-tabs/define'
 *   import '@gws0920/@gws0920/electron-tabs/styles.css'
 *
 * 幂等：重复调用不会重复注册，也不会覆盖宿主已经注册的自定义元素。
 */

import { defineTabBar } from './dom/tab-bar'
import { defineTabs } from './dom/tabs'

defineTabBar()
defineTabs()

export { defineTabBar, defineTabs }
