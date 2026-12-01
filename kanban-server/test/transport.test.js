import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms))

async function fixture(t, tls = 'off') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-transport-'))
  const listener = net.createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise(resolve => listener.close(resolve))
  const env = { ...process.env, PORT: String(port), DB_PATH: path.join(dir, 'board.db'), KANBAN_TOKEN: 'test-only', KANBAN_WEEKLY: '0' }
  delete env.TLS_KEY_FILE
  delete env.TLS_CERT_FILE
  let ca
  if (tls !== 'off') {
    const config = path.join(dir, 'openssl.conf')
    fs.writeFileSync(config, '[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=localhost\n[ext]\nsubjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,digitalSignature,keyEncipherment,keyCertSign\nextendedKeyUsage=serverAuth\n')
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-config', config, '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem')], { stdio: 'ignore' })
    env.TLS_KEY_FILE = path.join(dir, 'key.pem')
    if (tls === 'on') env.TLS_CERT_FILE = path.join(dir, 'cert.pem')
    ca = fs.readFileSync(path.join(dir, 'cert.pem'))
  }
  const child = spawn(process.execPath, ['server.js'], { cwd: appDir, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', data => { output += data })
  child.stderr.on('data', data => { output += data })
  t.after(async () => {
    if (child.exitCode === null) {
      const ended = once(child, 'exit')
      child.kill('SIGTERM')
      await ended
    }
    fs.rmSync(dir, { recursive: true, force: true })
  })
  for (let n = 0; n < 100 && child.exitCode === null && !output.includes('看板服务已启动'); n++) await wait(30)
  return { port, ca, child, output: () => output }
}

function snapshot({ port, ca }) {
  return new Promise((resolve, reject) => {
    const transport = ca ? https : http
    const req = transport.get({ hostname: '127.0.0.1', servername: 'localhost', port, path: '/api/snapshot', ca, headers: { authorization: 'Bearer test-only' } }, res => {
      let body = ''
      res.on('data', data => { body += data })
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }))
    })
    req.setTimeout(3000, () => req.destroy(new Error('snapshot timeout')))
    req.on('error', reject)
  })
}

test('未配置 TLS 时入口仍提供 HTTP 快照', async t => {
  const f = await fixture(t)
  const result = await snapshot(f)
  assert.equal(result.status, 200)
  assert.equal(result.body.revision, 0)
  assert.deepEqual(result.body.projects, [])
})

test('配置证书和密钥时入口提供通过证书校验的 HTTPS 快照', async t => {
  const f = await fixture(t, 'on')
  const result = await snapshot(f)
  assert.equal(result.status, 200)
  assert.equal(result.body.revision, 0)
  assert.deepEqual(result.body.cards, [])
})

test('只配置密钥时拒绝启动而不是降级为明文 HTTP', async t => {
  const f = await fixture(t, 'partial')
  for (let n = 0; n < 100 && f.child.exitCode === null; n++) await wait(10)
  assert.notEqual(f.child.exitCode, null, '错误 TLS 配置仍在监听')
  assert.notEqual(f.child.exitCode, 0)
  assert.match(f.output(), /TLS_KEY_FILE.*TLS_CERT_FILE/)
})
