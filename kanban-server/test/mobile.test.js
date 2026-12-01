import test from 'node:test'
import assert from 'node:assert/strict'
import request from './helpers.js'

test('手机静态页和清单无需 token，快照 API 仍需 token', async t => {
  const { base, close } = await request({ token: 'test-only' })
  t.after(close)
  for (const file of ['', 'src/app.js', 'src/styles.css', 'icon-192.png', 'sw.js']) {
    const response = await fetch(base + '/m/' + file)
    assert.equal(response.status, 200, file || 'index.html')
  }
  const manifestResponse = await fetch(base + '/m/manifest.webmanifest')
  assert.equal(manifestResponse.status, 200)
  const manifest = await manifestResponse.json()
  assert.equal(manifest.display, 'standalone')
  assert.equal(new URL(manifest.start_url, base + '/m/manifest.webmanifest').pathname, '/m/')
  for (const icon of manifest.icons) {
    const response = await fetch(new URL(icon.src, base + '/m/manifest.webmanifest'))
    assert.equal(response.status, 200, icon.src)
  }
  const denied = await fetch(base + '/api/snapshot')
  assert.equal(denied.status, 401)
  const allowed = await fetch(base + '/api/snapshot', { headers: { authorization: 'Bearer test-only' } })
  assert.equal(allowed.status, 200)
  assert.deepEqual((await allowed.json()).cards, [])
})
