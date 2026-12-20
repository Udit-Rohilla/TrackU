import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

// Exercise the actual shell effects with a fresh navigate callback on every path,
// as BrowserRouter does. Keep this test independent of sign-in and the network.
const source = readFileSync(new URL('../src/pages/AppShell.jsx', import.meta.url), 'utf8')
const tabs = source.match(/^const LAST_TABS = .*$/m)[0]
const effects = source.slice(source.indexOf('const navigate = useNavigate()'), source.indexOf('// The server sends reminders'))
function shell(initial, blocked=false) {
  const memory = []
  let saved = initial
  function visit(url) {
    const location = new URL(url,'https://test.invalid')
    let cursor=0
    const redirects=[]
    const hook = init => memory[cursor++] ??= init()
    runInNewContext(tabs+'\n'+effects,{
      location, window:{location},
      useState:fn=>[hook(fn)], useRef:value=>hook(()=>({current:value})),
      useEffect:effect=>effect(), useNavigate:()=> (path,options)=>redirects.push([path,options.replace]),
      localStorage:{
        getItem(){ if(blocked) throw Error(); return saved },
        setItem(key,path){ if(blocked) throw Error(); assert.equal(key,'tracku_last_tab'); saved=path },
      },
    })
    return redirects
  }
  return {visit, last:()=>saved}
}
test('clicking Settings after startup does not trigger another Notes redirect',()=>{
  const app=shell('/notes')
  assert.deepEqual(app.visit('/'),[['/notes',true]])
  app.visit('/notes')
  assert.deepEqual(app.visit('/settings'),[])
})
test('restored Notes never hijacks Settings, Board, other tabs or Back',()=>{
  const app=shell('/notes')
  assert.deepEqual(app.visit('/'),[['/notes',true]])
  assert.equal(app.last(),'/notes')
  for(const path of ['/notes','/settings','/','/calendar','/today','/recurring','/dashboard','/notes','/settings']){
    assert.deepEqual(app.visit(path),[])
    assert.equal(app.last(),path)
  }
  assert.deepEqual(app.visit('/vault'),[])
  assert.equal(app.last(),'/settings')
})
test('initial deep link, quick add and fragment do not trigger restore on a later visit',()=>{
  for(const path of ['/settings','/notes?n=1','/?add=1','/#section']){
    const app=shell('/notes')
    assert.deepEqual(app.visit(path),[])
    assert.deepEqual(app.visit('/'),[])
  }
})
test('unavailable storage, unknown routes and Vault cannot force a redirect',()=>{
  for(const path of ['/vault','/unknown','/',null]) assert.deepEqual(shell(path).visit('/'),[])
  const app=shell('/notes',true)
  assert.deepEqual(app.visit('/'),[])
  assert.deepEqual(app.visit('/settings'),[])
})
