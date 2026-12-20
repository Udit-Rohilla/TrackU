// Only normal documents can cross this boundary. The original ID remains attached
// to a blank secret row so that links and tag relations survive a round trip.
const fields = 'id,user_id,title,kind,plain_text,content,props,pinned,folder_id,updated_at,deleted_at'
const marker = token => 'move-v1:' + token
function check(ok) {
  if (!ok) throw new Error('Note move interrupted')
}
export function stageNote(doc, row, account, folder) {
  check(row.user_id === account && row.kind === 'doc' && !row.deleted_at && row.updated_at)
  check(!folder || doc.folders.some(f=>f.id===folder))
  const old = doc.entries.find(item=>item.id.toLowerCase()===row.id.toLowerCase())
  if (old) {
    check(old.sourceMarker && old.isNote && old.sourceVersion===row.updated_at &&
      old.title===row.title && old.secret===row.plain_text && old.favourite===row.pinned &&
      (old.sourceFolder ?? null)===row.folder_id)
    return {doc,item:old}
  }
  const item = {
    id:row.id, title:row.title, username:'', secret:row.plain_text, isNote:true, folder,
    favourite:row.pinned, sourceVersion:row.updated_at, sourceMarker:crypto.randomUUID(),
    sourceProps:JSON.stringify(row.props ?? {}),
    ...(row.content!=null ? {sourceBody:JSON.stringify(row.content)} : {}),
    ...(row.folder_id ? {sourceFolder:row.folder_id} : {}),
  }
  return {doc:{...doc,entries:[...doc.entries,item]},item}
}

export function normalFields(item,folders) {
  check(item.isNote===true && item.username==='')
  return {
    title:item.title, kind:'doc', plain_text:item.secret, pinned:item.favourite,
    folder_id:folders.some(f=>f.id===item.sourceFolder) ? item.sourceFolder : null,
    content:item.sourceBody ? JSON.parse(item.sourceBody) : {
      type:'doc',content:item.secret.split('\n').map(text=>({
        type:'paragraph',content:text?[{type:'text',text}]:[],
      })),
    },
    props:JSON.parse(item.sourceProps ?? '{}'), iv:null,
  }
}

export async function moveInto({client,account,id,folder,doc,commit,live}) {
  const {data:row,error}=await client.from('notes').select(fields).eq('user_id',account)
    .eq('id',id).eq('kind','doc').is('deleted_at',null).single()
  check(!error && row?.id===id && live())
  const staged=stageNote(doc,row,account,folder)
  await commit(staged.doc)
  check(live())
  let change=client.from('notes').update({
    title:'',plain_text:'',content:null,props:{},kind:'secret',pinned:false,
    folder_id:null,iv:marker(staged.item.sourceMarker),
  }).eq('user_id',account).eq('id',id).eq('kind','doc')
    .eq('updated_at',row.updated_at).eq('pinned',row.pinned).is('deleted_at',null)
  change=row.folder_id ? change.eq('folder_id',row.folder_id) : change.is('folder_id',null)
  const result=await change.select('id').single()
  check(!result.error && result.data?.id===id)
}

export async function moveOut({client,account,item,doc,commit,live}) {
  check(item.isNote && doc.entries.includes(item) && live())
  const id=item.id.toLowerCase()
  let folders=[]
  if(item.sourceFolder) {
    const result=await client.from('note_folders').select('id').eq('user_id',account).eq('id',item.sourceFolder)
    check(!result.error)
    folders=result.data
  }
  const row=normalFields(item,folders)
  check(live())
  const table=client.from('notes')
  const action=item.sourceMarker
    ? table.update(row).eq('id',id).eq('user_id',account).eq('kind','secret')
      .eq('iv',marker(item.sourceMarker)).is('deleted_at',null)
    : table.insert({...row,id,user_id:account})
  const {data,error}=await action.select('id,user_id,kind,title,plain_text').single()
  check(!error && data?.id===id && data.user_id===account && data.kind==='doc' &&
    data.title===item.title && data.plain_text===item.secret && live())
  await commit({...doc,entries:doc.entries.filter(e=>e.id!==item.id)})
}
