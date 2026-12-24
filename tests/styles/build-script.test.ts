import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * 构建脚本的结构性断言：**不执行** `scripts/build-styles.mjs`（不跑 CLI，保持确定性）。
 * 只保证「编译入口 / 输出路径 / 压缩 / gzip 统计 / dom 目录缺失容忍」这几件事不会在重构中丢掉。
 */

// 注意：不要写 `new URL('...', import.meta.url)` —— Vite 会把它当成静态资源 URL 改写。
const here = dirname(fileURLToPath(import.meta.url))
const scriptPath = resolve(here, '../../scripts/build-styles.mjs')
const src = readFileSync(scriptPath, 'utf8')

describe('scripts/build-styles.mjs', () => {
  it('should 复用 @tailwindcss/cli when 编译样式', () => {
    expect(src).toContain('@tailwindcss/cli')
    expect(src).toContain('bin')
    expect(src).toContain('spawnSync')
  })

  it('should 编译 src/styles/tailwind.css when 指定入口', () => {
    expect(src).toContain("join(root, 'src', 'styles', 'tailwind.css')")
    expect(src).toContain("export const INPUT")
    expect(src).toContain("'--input', INPUT")
  })

  it('should 输出到 dist/styles.css when 指定产物', () => {
    expect(src).toContain("join(root, 'dist', 'styles.css')")
    expect(src).toContain("export const OUTPUT")
    expect(src).toContain("'--output', OUTPUT")
  })

  it('should 压缩产物 when 默认构建', () => {
    expect(src).toContain("'--minify'")
    expect(src).toContain('--no-minify')
  })

  it('should 打印原始与 gzip 大小 when 构建成功', () => {
    expect(src).toContain('gzipSync')
    expect(src).toContain('原始')
    expect(src).toContain('gzip')
  })

  it('should 容忍 src/dom 缺失 when @source 目录不存在', () => {
    expect(src).toContain("join(root, 'src', 'dom')")
    // 只警告，不失败：不能对不存在的目录调用会抛错的东西
    expect(src).toContain('existsSync(DOM_DIR)')
    expect(src).toContain('console.warn')
    expect(src).not.toContain('readdirSync(DOM_DIR)')
  })

  it('should 在失败时返回非零退出码 when 编译出错', () => {
    expect(src).toContain('process.exit(1)')
    expect(src).toContain('res.status !== 0')
  })
})
