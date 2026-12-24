#!/usr/bin/env node
/**
 * electron-tabs · 样式构建
 *
 * 用 @tailwindcss/cli 把 src/styles/tailwind.css 编译成 dist/styles.css（压缩），
 * 并打印产物大小与 gzip 大小。
 *
 * 设计要点：
 *  - 不引入额外的编译器依赖，直接复用 devDependency `@tailwindcss/cli` 的 bin；
 *  - @source 指向的 src/dom 目录不存在 / 为空时**不会**失败（已验证），
 *    这里只在目录缺失时打一条警告，方便发现「忘了写 dom 层」的情况；
 *  - 产物 dist/ 已被 .gitignore 忽略。
 *
 * 用法：node scripts/build-styles.mjs [--no-minify] [--silent]
 */
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

/** 编译入口（唯一样式来源） */
export const INPUT = join(root, 'src', 'styles', 'tailwind.css')
/** 编译产物 */
export const OUTPUT = join(root, 'dist', 'styles.css')
/** @source 扫描的 dom 层目录（缺失只警告，不失败） */
export const DOM_DIR = join(root, 'src', 'dom')

const argv = new Set(process.argv.slice(2))
const minify = !argv.has('--no-minify')
const silent = argv.has('--silent')

/** 解析 @tailwindcss/cli 的可执行入口 */
function resolveCli () {
  const require = createRequire(import.meta.url)
  const pkgPath = require.resolve('@tailwindcss/cli/package.json')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.tailwindcss
  if (!bin) throw new Error('@tailwindcss/cli 未声明 bin.tailwindcss')
  return { entry: resolve(dirname(pkgPath), bin), version: pkg.version }
}

function formatBytes (n) {
  if (n < 1024) return `${n} B`
  return `${(n / 1024).toFixed(2)} KiB`
}

function main () {
  if (!existsSync(INPUT)) {
    console.error(`[build:css] 入口不存在：${INPUT}`)
    process.exit(1)
  }
  if (!existsSync(DOM_DIR)) {
    console.warn(
      `[build:css] 警告：未找到 ${DOM_DIR}，` +
      '产物将只包含 token / base / components，不含任何工具类。'
    )
  }

  const { entry, version } = resolveCli()
  const args = [
    entry,
    '--input', INPUT,
    '--output', OUTPUT,
    '--cwd', root,
    '--silent',
  ]
  if (minify) args.push('--minify')

  const res = spawnSync(process.execPath, args, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] })
  if (res.error) {
    console.error(`[build:css] 无法启动 @tailwindcss/cli：${res.error.message}`)
    process.exit(1)
  }
  if (res.status !== 0) {
    console.error(`[build:css] @tailwindcss/cli 退出码 ${res.status}`)
    process.exit(res.status ?? 1)
  }

  if (!existsSync(OUTPUT)) {
    console.error(`[build:css] 未生成产物：${OUTPUT}`)
    process.exit(1)
  }

  const raw = readFileSync(OUTPUT)
  const gzip = gzipSync(raw, { level: 9 })
  const rules = (raw.toString('utf8').match(/\{/g) || []).length

  if (!silent) {
    console.log(`[build:css] tailwindcss v${version}${minify ? '（minify）' : ''}`)
    console.log(`[build:css] ${INPUT}`)
    console.log(`[build:css]   → ${OUTPUT}`)
    console.log(`[build:css] 原始  ${formatBytes(statSync(OUTPUT).size)}  (${raw.length} bytes)`)
    console.log(`[build:css] gzip  ${formatBytes(gzip.length)}  (${gzip.length} bytes)`)
    console.log(`[build:css] 大括号数 ${rules}`)
  }
}

main()
