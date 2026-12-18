import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stageNote, normalFields, moveInto, moveOut } from '../src/lib/vaultNoteMoves.js'

const account=crypto.randomUUID(), id=crypto.randomUUID(), folder=crypto.randomUUID()
const row={id,user_id:account,kind:'doc',title:'Example',plain_text:'one\ntwo',folder_id:folder,
  pinned:true,props:{label:'sample'},updated_at:'2026-12-15T12:00:00Z',deleted_at:null,
  content:{type:'doc',content:[{type:'heading',attrs:{level:1},content:[{type:'text',text:'one'}]}]}}
const doc={folders:[],entries:[]}
function fake(source) {
  const state={row:structuredClone(source),writes:0}
  state.from=table=>{
    const filters=[]
    let change,insert
    return {
      select(){return this},
      eq(k,v){filters.push([k,v]);return this},
      is(k,v){return this.eq(k,v)},
      update(p){change=p;return this},
      insert(p){insert=p;return this},
      then(resolve){assert.equal(table,'note_folders');resolve({data:[{id:folder}]})},
      async single(){
        if(insert && state.row) return {error:true}
        if(!insert && !filters.every(([k,v])=>state.row[k]===v)) return {error:true}
        if(change || insert) {
          state.writes++
          state.row=insert ?? {...state.row,...change}
        }
        return {data:structuredClone(state.row)}
      }
    }
  }
  return state
}
const live=()=>true
test('verified move removes readable fields and restores rich content, folder, metadata and pin',async()=>{
 const client=fake(row)
 let encrypted
 await moveInto({client,account,id,folder:'',doc,live,commit:async next=>{
   assert.equal(client.writes,0)
   encrypted=next
 }})
 assert.equal(client.row.kind,'secret')
 assert.equal(client.row.title+client.row.plain_text,'')
 assert.equal(client.row.content,null)
 assert.deepEqual(client.row.props,{})
 assert.equal(client.row.deleted_at,null)
 await moveOut({client,account,item:encrypted.entries[0],doc:encrypted,live,commit:async next=>{
   assert.equal(client.row.kind,'doc')
   assert.deepEqual(client.row.content,row.content)
   assert.equal(client.row.folder_id,folder)
   assert.equal(client.row.pinned,true)
   assert.deepEqual(client.row.props,row.props)
   assert.equal(next.entries.length,0)
 }})
})
test('wrong account, Trash, passwords and stale notes cannot move',()=>{
 for(const patch of [{user_id:crypto.randomUUID()},{deleted_at:'now'},{kind:'secret'},{kind:'entry'}]){
   assert.throws(()=>stageNote(doc,{...row,...patch},account,''))
 }
 assert.throws(()=>normalFields({isNote:false},[]))
 const staged=stageNote(doc,row,account,'')
 assert.equal(stageNote(staged.doc,row,account,'').doc.entries.length,1)
 assert.throws(()=>stageNote(staged.doc,{...row,updated_at:'changed'},account,''))
 assert.equal(normalFields(staged.item,[]).folder_id,null)
})
test('write failure, cancellation and concurrent edit keep source',async()=>{
 for(const why of ['offline','lock','conflict']){
   const client=fake(row)
   let current=true
   await assert.rejects(moveInto({client,account,id,folder:'',doc,live:()=>current,commit:async()=>{
     if(why==='offline')throw new Error('offline')
     if(why==='lock')current=false
     if(why==='conflict')client.row.updated_at='changed'
   }}))
   assert.equal(client.writes,0)
   assert.equal(client.row.kind,'doc')
 }
})
test('wrong marker cannot overwrite another copy or discard encrypted data',async()=>{
 const {item,doc:next}=stageNote(doc,row,account,'')
 const client=fake({...row,kind:'secret',iv:'different'})
 let saved=false
 await assert.rejects(moveOut({client,account,item,doc:next,live,commit:async()=>{saved=true}}))
 assert(!saved && !client.writes)
})
test('new secure note publishes only on acknowledgement, preserving blank lines',async()=>{
 const item={id,username:'',title:'Example',secret:'a\n\nb',isNote:true,favourite:false}
 const client=fake(null)
 await moveOut({client,account,item,doc:{entries:[item]},live,commit:async next=>{
   assert.equal(client.row.content.content.length,3)
   assert.equal(next.entries.length,0)
 }})
})
