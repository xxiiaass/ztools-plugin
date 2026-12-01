import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..')

test('SW 缓存版本与入口资源版本必须同步，避免发版后 PWA 拿到旧缓存', () => {
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8')
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8')

  const cacheVersion = sw.match(/kanban-shell-v(\d+)/)?.[1]
  assert.ok(cacheVersion, 'sw.js 应有 kanban-shell-vN 缓存名')

  const assetVersions = [...html.matchAll(/\?v=(\d+)/g)].map((m) => m[1])
  assert.ok(assetVersions.length >= 2, 'index.html 的 CSS 和 JS 都应带版本号')
  for (const v of assetVersions) {
    assert.equal(v, cacheVersion, '入口资源版本号必须与 SW 缓存版本一致，否则已安装 PWA 拿不到新代码')
  }
})
