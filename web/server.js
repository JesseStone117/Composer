import { createServer } from 'node:http'
import { readdirSync, statSync, createReadStream, constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { extname, join } from 'node:path'

const root = new URL('./public/', import.meta.url)
const library=process.env.COMPOSER_LIBRARY || fileURLToPath(new URL('./library/',import.meta.url))

async function libraryFile(name) {
  const path=join(library,name)
  // Windows lacks O_NOFOLLOW. Refuse links there as well.
  if(!constants.O_NOFOLLOW && !(await lstat(path)).isFile())
    throw Object.assign(new Error('Invalid file'),{code:'ENOENT'})
  return open(path,constants.O_RDONLY | (constants.O_NOFOLLOW||0) | constants.O_NONBLOCK)
}

// The publisher links the descriptor last. Never expose an incomplete pair.
async function studioInfo(name,size) {
  const descriptor=await libraryFile(name.replace(/\.zip$/,'.json'))
  try {
    const st=await descriptor.stat()
    if(!st.isFile() || st.size<29 || st.size>1024)return null
    const bytes=Buffer.alloc(st.size)
    if((await descriptor.read(bytes,0,st.size,0)).bytesRead!==st.size)return null
    let info
    try {info=JSON.parse(bytes)} catch {return null}
    return info?.size===size && typeof info.sha256==='string' &&
      /^[a-f0-9]{64}$/.test(info.sha256) && Object.keys(info).length===2 ? bytes : null
  } finally {
    await descriptor.close()
  }
}

// The SSH publisher atomically swaps the catalog. Read each request
// from one open descriptor so simultaneous uploads cannot change its size.
async function piece(name,req,res){
  let handle
  try {
    const studio=name.includes('.studio.')
    const zip=name.endsWith('.zip'),audio=name.endsWith('.stages.mp3')
    handle=await libraryFile(studio?name.replace(/\.json$/,'.zip'):name)
    const st=await handle.stat()
    const max=audio?24*1024*1024:studio?750*1024*1024:name==='study.json'?4096:(['public.json','index.bin'].includes(name)?2:100)*1024*1024
    if(!st.isFile() || st.size<29 || st.size>max) {
      res.writeHead(404).end()
      return
    }
    const info=studio && await studioInfo(name,st.size)
    if(studio && !info)return res.writeHead(404).end()
    res.setHeader('Content-Type',audio?'audio/mpeg':zip?'application/zip':name.endsWith('.json')?'application/json; charset=utf-8':'application/octet-stream')
    res.setHeader('Content-Length',studio && !zip?info.length:st.size)
    if(req.method==='HEAD'||res.destroyed)return res.end()
    if(studio && !zip)return res.end(info)
    const stream=handle.createReadStream({end:st.size-1})
    handle=null
    stream.on('error',()=>res.destroy())
    res.on('close',()=>stream.destroy())
    stream.pipe(res)
  } catch(err) {
    if(!res.headersSent)res.writeHead(['ENOENT','ELOOP','ENOTDIR'].includes(err.code)?404:503).end()
    else res.destroy()
  } finally {
    if(handle)await handle.close()
  }
}
const mime = {'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript',
  '.svg':'image/svg+xml','.json':'application/json','.mix':'audio/mpeg',
  '.bin':'application/octet-stream','.txt':'text/plain; charset=utf-8'}
const files = new Map()
for (const dir of ['', 'tones/', 'studio/']) {
  for (const entry of readdirSync(new URL(dir,root),{withFileTypes:true})) {
    const path = dir+entry.name
    if (entry.isFile() && mime[extname(path)] && !entry.name.startsWith('.'))
      files.set('/'+path, fileURLToPath(new URL(path,root)))
  }
}
files.set('/',files.get('/index.html'))
const server = createServer((req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'; media-src 'self' blob:")
  res.setHeader('X-Robots-Tag','noindex, nofollow')
  const path = req.url.split('?')[0]
  if (!['GET','HEAD'].includes(req.method)) return res.writeHead(405,{Allow:'GET, HEAD'}).end()
  if (path === '/health') return res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({service:'composer-melody-editor',ok:true}))
  if(path.startsWith('/library/')){
    res.setHeader('Cache-Control',path.endsWith('.json')?'no-store':'private,no-store')
    if(!/^\/library\/(?:(?:public|study|[a-f0-9]{32})\.json|(?:index|[a-f0-9]{32})\.bin|[a-f0-9]{32}\.(?:studio\.(?:zip|json)|stages\.mp3))$/.test(path))return res.writeHead(404).end()
    return void piece(path.slice(9),req,res).catch(()=>res.destroy())
  }
  const file = files.get(path)
  if (!file) return res.writeHead(404).end()
  const size = statSync(file).size
  const ext = extname(file)
  res.setHeader('Content-Type',mime[ext])
  res.setHeader('Cache-Control', path==='/study.bin'?'no-store':
    ['.bin','.mix'].includes(ext)?'private,max-age=3600':'no-cache')
  res.setHeader('Accept-Ranges','bytes')
  let start=0,end=size-1
  if (req.headers.range) {
    const match=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range)
    if (match && (match[1]||match[2])) {
      start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]))
      end=match[1]&&match[2]?Math.min(size-1,Number(match[2])):size-1
    } else start=size
    if (start>end) return res.writeHead(416,{'Content-Range':'bytes */'+size}).end()
    res.statusCode=206
    res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+size)
  }
  res.setHeader('Content-Length',end-start+1)
  if (req.method==='HEAD') return res.end()
  const stream=createReadStream(file,{start,end})
  stream.on('error',()=>res.destroy())
  res.on('close',()=>stream.destroy())
  stream.pipe(res)
})
server.listen(Number(process.env.PORT || 4173),'127.0.0.1',()=>console.log('Composer listening on',server.address().port))
