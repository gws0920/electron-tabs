import { defineConfig } from 'tsup'

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    define: 'src/define.ts',
    'core/index': 'src/core/index.ts',
    'ai/index': 'src/ai/index.ts',
    'electron/main': 'src/electron/main.ts',
    'electron/preload': 'src/electron/preload.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2022',
  splitting: false,
  treeshake: true,
  external: ['electron'],
})
