// Offline integration test for the read-only library. No SSH or deployment.
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createCipheriv, randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {mkdtemp, realpath, rename, rm, rmdir, writeFile} from 'node:fs/promises'
import {request} from 'node:http'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'

async function start(t, library) {
  const child = spawn(process.execPath, [fileURLToPath(new URL('./web/server.js', import.meta.url))], {
    env: {...process.env, COMPOSER_LIBRARY: library, PORT: '0'},
    stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true
  })
  const exited = once(child, 'close')
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await exited
  })
  for await (const line of createInterface({input: child.stdout})) {
    const match = /^Composer listening on (\d+)$/.exec(line)
    if (match) return Number(match[1])
  }
  throw new Error('Composer exited before listening')
}

// Supply the raw path so the client can't normalize dot segments before the test.
function read(port, path, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = request({host: '127.0.0.1', port, path, method, agent: false}, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('error', reject)
      res.on('end', () => resolve({
        status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)
      }))
    })
    req.on('error', reject)
    req.end()
  })
}

test('a running Composer sees encrypted files published and replaced locally', {timeout: 15000}, async t => {
  const root = await realpath(fileURLToPath(new URL('.', import.meta.url)))
  const library = await mkdtemp(join(root, '.library-test-'))
  const owned = new Set()
  t.after(async () => {
    for (const file of owned) await rm(file, {force: true})
    await rmdir(library)
  })
  const port = await start(t, library)
  const key = randomBytes(32)
  function encrypted(payload) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    return Buffer.concat([iv, cipher.update(JSON.stringify(payload)), cipher.final(), cipher.getAuthTag()])
  }
  async function replace(name, bytes) {
    const target = join(library, name)
    const incoming = target + '.new'
    await writeFile(incoming, bytes, {flag: 'wx'})
    owned.add(incoming)
    await rename(incoming, target)
    owned.add(target)
  }
  async function check(name, bytes) {
    for (const method of ['GET', 'HEAD']) {
      const {status, headers, body} = await read(port, '/library/' + name, method)
      assert.equal(status, 200)
      assert.match(headers['cache-control'], /\bno-store\b/)
      assert.equal(headers['content-type'], name.endsWith('.mp3')?'audio/mpeg':name.endsWith('.json')?'application/json; charset=utf-8':'application/octet-stream')
      assert.equal(Number(headers['content-length']), bytes.length)
      assert.deepEqual(body, method === 'GET' ? bytes : Buffer.alloc(0))
    }
  }
  const id = '0123456789abcdef'.repeat(2)
  const track = id + '.bin'
  for (const [name,content] of [
    ['public.json',{format:'composer-library-1',pieces:[]}],
    ['study.json',{format:'composer-notes-2',notes:[]}],
    [id+'.json',{format:'composer-piece-1',title:'Public test'}]
  ]) {
    const bytes=Buffer.from(JSON.stringify(content))
    await replace(name,bytes)
    await check(name,bytes)
  }
  const preview = Buffer.concat([Buffer.from('ID3'),Buffer.alloc(316)])
  await replace(id+'.stages.mp3',preview)
  await check(id+'.stages.mp3',preview)
  for(const name of [id+'.mp3',id+'.stages.mp3.tmp',id.slice(1)+'.stages.mp3','hidden.json',id+'.json.tmp','study.json.tmp',id.slice(1)+'.json']){
    await replace(name, Buffer.alloc(128))
    assert.equal((await read(port, '/library/'+name)).status,404)
  }
  await replace('study.json', Buffer.alloc(4097))
  assert.equal((await read(port,'/library/study.json')).status,404)
  for (const name of ['index.bin', track]) {
    const missing = await read(port, '/library/' + name)
    assert.equal(missing.status, 404)
    assert.match(missing.headers['cache-control'], /\bno-store\b/)
  }
  for (const title of ['First', 'A longer revision']) {
    const piece = encrypted({format: 'composer-piece-1', title, mix: randomBytes(512).toString('base64')})
    const index = encrypted({format: 'composer-library-1', pieces: [{id, title}]})
    await replace(track, piece)
    await replace('index.bin', index)
    await check('index.bin', index)
    await check(track, piece)
  }

  // Even a file that exists on disk must be invisible under a malformed ID.
  const invalid = id.slice(1) + '.bin'
  await replace(invalid, encrypted({title: 'Hidden'}))
  for (const name of [invalid, id.toUpperCase() + '.bin', track + '.new',
                      '../library/index.bin', 'x/../index.bin', '%2e%2e/index.bin']) {
    assert.equal((await read(port, '/library/' + name)).status, 404, name)
  }
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const response = await read(port, '/library/' + track, method)
    assert.equal(response.status, 405)
    assert.equal(response.headers.allow, 'GET, HEAD')
  }
  for (const size of [28, 2 * 1024 * 1024 + 1]) {
    await replace('index.bin', Buffer.alloc(size))
    assert.equal((await read(port, '/library/index.bin')).status, 404)
  }
  const health = await read(port, '/health')
  assert.equal(health.status, 200)
  assert.deepEqual(JSON.parse(health.body), {service: 'composer-melody-editor', ok: true})
})
