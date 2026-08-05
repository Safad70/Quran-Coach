// Compile and run a spike/*.ts check.
//
// Uses tsc rather than the vite/esbuild toolchain on purpose: tsc is pure
// JavaScript, so these checks run on any platform even when node_modules was
// installed for a different one (the native esbuild binary is per-platform).
//
// Usage: node scripts/run-spike.mjs spike/follow_test.ts

import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const entry = process.argv[2]
if (!entry) {
  console.error('usage: node scripts/run-spike.mjs <spike/file.ts>')
  process.exit(1)
}

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const outDir = path.join(root, '.tmp-test')
const tsc = path.join(root, 'node_modules', 'typescript', 'lib', 'tsc.js')

// The app is "type": "module", so opt this directory back out or node reads the
// compiled CommonJS as ESM.
mkdirSync(outDir, { recursive: true })
writeFileSync(path.join(outDir, 'package.json'), '{ "type": "commonjs" }\n')

const compile = spawnSync(
  process.execPath,
  [
    tsc,
    '--ignoreConfig', // the app's tsconfig targets a bundler, not node
    entry,
    '--outDir',
    outDir,
    '--module',
    'commonjs',
    '--moduleResolution',
    'node',
    '--ignoreDeprecations',
    '6.0',
    '--target',
    'ES2022',
    '--lib',
    'ES2022,DOM',
    '--skipLibCheck',
    '--strict',
  ],
  { cwd: root, stdio: 'inherit' },
)
if (compile.status !== 0) process.exit(compile.status ?? 1)

const compiled = path.join(outDir, entry.replace(/\.ts$/, '.js'))
const run = spawnSync(process.execPath, [compiled], { cwd: root, stdio: 'inherit' })
process.exit(run.status ?? 1)
