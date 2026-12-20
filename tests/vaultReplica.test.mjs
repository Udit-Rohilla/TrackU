import test from 'node:test'
import assert from 'node:assert/strict'
import {syncReplica} from '../src/lib/vaultReplica.js'
import {encodeRecords,decodeRecords} from '../src/lib/vaultRecords.js'

const id = () => crypto.randomUUID()
const blank = () => ({revision:id(),ancestors:[],folders:[],entries:[]})
const entry = () => ({id:id(),title:id(),folder:'',username:'',secret:id(),isNote:true,favourite:false})
async function fixture() {
  const scope = {account:id(),vault:id(),isCurrent:()=>true,
    key:await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])}
  const rows = new Map(), receipts = new Map(), writes = []
  let seq = 0
  const client = {async rpc(method,p) {
    if (method === 'vault_pull') return {data:[...rows.values()].filter(r=>r.change_seq>p.p_after)
      .sort((a,b)=>a.change_seq-b.change_seq).slice(0,p.p_limit)}
    writes.push(p)
    if (receipts.has(p.p_mutation)) return receipts.get(p.p_mutation)
    if ((rows.get(p.p_item)?.item_revision ?? 0) !== p.p_base) return {error:{code:'V0001'}}
    rows.set(p.p_item,{item_id:p.p_item,item_revision:p.p_base+1,change_seq:++seq,envelope:p.p_envelope})
    receipts.set(p.p_mutation,{data:p.p_base+1})
    if (client.drop) { client.drop=false; throw new Error('offline') }
    return receipts.get(p.p_mutation)
  }}
  function device() {
    return {doc:blank(),state:null, async run(){
      return syncReplica(client,scope,this.doc,this.state,async (state,doc)=>{
        this.state=structuredClone(state)
        this.doc=structuredClone(doc)
      })
    }}
  }
  return {a:device(),b:device(),writes,scope,client}
}
test('incremental sync preserves independent edits, empty folders, moves, deletes and conflicts',async()=>{
  const {a,b,writes}=await fixture()
  const folder = {id:id(),name:id()}
  a.doc.folders.push(folder)
  const note = {...entry(),folder:folder.id}
  a.doc.entries.push(note)
  await a.run()
  await b.run()
  assert.deepEqual(b.doc.entries,[note])
  b.doc.entries[0].folder=''
  a.doc.folders[0].name='new'
  await a.run()
  await b.run()
  await a.run()
  assert.equal(writes.length,4)
  assert.equal(b.doc.folders[0].name,'new')
  assert.equal(a.doc.entries[0].folder,'')
  b.doc.entries[0].title='offline change'
  a.doc.entries=[]
  await a.run()
  assert.equal((await b.run()).conflict,true)
  assert.equal(b.doc.entries[0].title,'offline change')
  assert.equal(writes.length,5)
})
test('lost receipt survives restart with encrypted state and retains later edits',async()=>{
  const {a,b,client,writes}=await fixture()
  const note=entry()
  a.doc.entries.push(note)
  client.drop=true
  await assert.rejects(a.run(),/offline/)
  assert.equal(a.state.pending.length,1)
  assert(!JSON.stringify(a.state).includes(note.secret))
  a.doc.entries[0].favourite=true
  await a.run()
  assert.deepEqual(writes[0],writes[1])
  assert.equal(a.state.pending.length,0)
  await b.run()
  assert.equal(b.doc.entries[0].favourite,true)
})
test('lock during pull prevents cache publication and account switches reject prior state',async()=>{
  const {a,scope,client}=await fixture()
  await a.run()
  const stamp=a.state
  scope.account=id()
  await assert.rejects(a.run(),/Wrong Vault/)
  scope.account=stamp.account
  let unlocked=true
  scope.isCurrent=()=>unlocked
  client.rpc=async()=>{unlocked=false;return {data:[]}}
  await assert.rejects(a.run(),/session changed/)
  assert.equal(a.state,stamp)
})
test('reject invalid relationships, collisions, oversized items and mismatched payload IDs',()=>{
  const e=entry()
  assert.throws(()=>encodeRecords({folders:[],entries:[{...e,folder:id()}]}))
  assert.throws(()=>encodeRecords({folders:[{id:e.id,name:'a'}],entries:[e]}))
  assert.throws(()=>encodeRecords({folders:[],entries:[{...e,secret:'x'.repeat(65536)}]}))
  assert.throws(()=>decodeRecords([[id(),{type:'note',v:1,entry:e}]]))
})

test('browser restart retries sealed state without exporting it and refuses a concurrent save',async()=>{
  const {syncBrowserVault}=await import('../src/lib/vaultBrowserSync.js')
  const {editDocument,decryptDocument}=await import('../src/lib/vaultPortable.js')
  const {client,scope,writes}=await fixture()
  const {key,account,vault}=scope
  const note=entry()
  const {packet}=await editDocument({account,vault},key,{...blank(),entries:[note]})
  let row={packet,stamp:id()}
  const store=async(user,change)=>{
    assert.equal(user,account)
    if (change) {
      if (!change.live() || change.expected!==row.stamp) throw new Error('stale')
      row={packet:change.packet,stamp:id(),replica:change.replica}
    }
    return structuredClone(row)
  }
  client.drop=true
  await assert.rejects(syncBrowserVault(client,scope,store),/offline/)
  assert(row.replica instanceof Uint8Array)
  assert(!('replica' in row.packet))
  assert(!new TextDecoder().decode(row.replica).includes(note.secret))
  const resumed=await syncBrowserVault(client,scope,store)
  assert.deepEqual(writes[0],writes[1])
  assert.deepEqual((await decryptDocument(resumed.row.packet,key)).entries,[note])
  const rpc=client.rpc
  client.rpc=async(...args)=>{row.stamp=id();return rpc(...args)}
  await assert.rejects(syncBrowserVault(client,scope,store),/stale/)
  row.replica[0]^=1
  await assert.rejects(syncBrowserVault(client,scope,store))
})

test('pinned notes with optional fields sync without placeholder text', async () => {
  const {a,b}=await fixture()
  const notes=[['',''],['Title',''],['','Body']].map(([title,secret])=>({...entry(),title,secret,favourite:true}))
  a.doc.entries.push(...notes)
  await a.run()
  await b.run()
  assert.equal(b.doc.entries.length,notes.length)
  for (const note of notes) assert.deepEqual(b.doc.entries.find(e=>e.id===note.id),note)
})
