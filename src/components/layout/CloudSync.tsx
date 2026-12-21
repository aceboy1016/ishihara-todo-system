import { useEffect, useState } from 'react'

type Snapshot = Record<string,string>
type Remote = {revision:number, data?:Snapshot}
const prefix = 'ishihara.cloud.'
const endpoint = (import.meta.env.VITE_TODO_URL || '') + '/rest/v1/rpc/todo_sync'
const apiKey = import.meta.env.VITE_TODO_PUBLISHABLE_KEY as string
const allowed = (k:string) => /^(strategic-todo-(tasks-week[0-9]+|recurring-tasks|goals)|ishihara-custom-categories|ishihara-worklog)$/.test(k)
function snapshot():Snapshot {
  return Object.fromEntries(Object.keys(localStorage).filter(allowed).sort().map(k=>[k, localStorage.getItem(k)!]))
}
function validate(data:Snapshot) {
  if(!Object.keys(data).some(k=>k.startsWith('strategic-todo-tasks-week'))) throw Error('週のデータがありません')
  for(const [k,v] of Object.entries(data)){
    if(!allowed(k)||typeof v!=='string') throw Error('対象外のデータです')
    const value=JSON.parse(v)
    if(!k.endsWith('-goals') && !Array.isArray(value)) throw Error('形式を確認してください')
  }
}
function replace(data:Snapshot) {
  validate(data)
  const old=snapshot()
  localStorage.setItem(prefix+'backup',JSON.stringify(old))
  const write=(s:Snapshot)=>{
    Object.keys(snapshot()).forEach(k=>localStorage.removeItem(k))
    Object.entries(s).forEach(([k,v])=>localStorage.setItem(k,v))
  }
  try {write(data)} catch(e){write(old);throw e}
}
async function rpc(token:string,expected?:number,data?:Snapshot):Promise<Remote>{
  if(!/^[a-f0-9]{64}$/.test(token)) throw Error('接続コードを確認してください')
  if(data) validate(data)
  const res=await fetch(endpoint,{method:'POST',headers:{apikey:apiKey,'Content-Type':'application/json'},
    body:JSON.stringify({device_token:token,expected,data}),signal:AbortSignal.timeout(15000),referrerPolicy:'no-referrer'})
  if(!res.ok) throw Error(res.status===409?'別の端末で更新されました。再確認してください':res.status===403||res.status===401?'接続コードを確認してください':'通信に失敗しました。端末のデータは残っています')
  const row=await res.json()
  if(!Number.isSafeInteger(row?.revision)) throw Error('応答を確認できません')
  return row
}
const read=(k:string)=>localStorage.getItem(prefix+k)
const put=(k:string,v:string)=>localStorage.setItem(prefix+k,v)
function mark(revision:number,data:Snapshot){
  put('base',JSON.stringify(data))
  put('revision',String(revision))
}
export function CloudSync(){
  const [token,setToken]=useState(()=>read('key')||'')
  const [status,show]=useState(token?'同期を確認中':'この端末のみ')
  const [open,toggle]=useState(false)
  const [busy,lock]=useState(false)
  const [version,bump]=useState(0)
  useEffect(()=>{
    if(!apiKey||!import.meta.env.VITE_TODO_URL||!token||busy||open)return
    let stopped=false, running=false, next=0, previous='', retry=0
    const run=async()=>{
      if(stopped||running||document.hidden||Date.now()<retry||read('key')!==token)return
      running=true
      try{
        const local=snapshot(), raw=JSON.stringify(local), rev=Number(read('revision'))
        if(previous!==raw){ previous=raw; if(raw!==read('base'))show('端末に保存・送信待ち'); return }
        if(raw!==read('base')){
          if(!rev){show('初回設定が必要です');return}
          show('保存中…')
          const result=await rpc(token,rev,local)
          if(stopped||read('key')!==token)return
          mark(result.revision,local)
          next=Date.now()+180000
          show('クラウドに保存済み')
        }else if(Date.now()>=next){
          const row=await rpc(token)
          if(stopped)return
          next=Date.now()+180000
          show(row.revision===rev?'同期済み':'他の端末に更新あり・受信する')
        }
      }catch(e){retry=Date.now()+60000; show(e instanceof Error?e.message:'同期停止中')}
      finally{running=false}
    }
    const check=()=>{next=0;void run()}
    const id=setInterval(run,1800)
    document.addEventListener('visibilitychange',check)
    return ()=>{stopped=true;clearInterval(id);document.removeEventListener('visibilitychange',check)}
  },[token,busy,open,version])
  async function connect(key:string,send=false){
    lock(true)
    try{
      const before=snapshot(), raw=JSON.stringify(before)
      const row=await rpc(key)
      if(raw!==JSON.stringify(snapshot()))throw Error('変更がありました。再度お試しください')
      if(!row.revision||send){
        if(!confirm(row.revision?'サーバーの最新版をこの端末の全週データで置き換えますか？':'この端末の全週のタスク・繰り返し・目標・カテゴリをクラウドに保存しますか？'))return
        const saved=await rpc(key,row.revision,before)
        mark(saved.revision,before)
      }else{
        if(!row.data)throw Error('データを確認できません')
        validate(row.data)
        if(raw!==JSON.stringify(row.data)){
          if(!confirm('クラウドの全週データを読み込んで再表示します。未送信の編集も置き換わります。端末に直前の控えを1件残します。'))return
          replace(row.data)
          mark(row.revision,snapshot())
          put('key',key)
          location.reload()
          return
        }
        mark(row.revision,before)
      }
      put('key',key);setToken(key);show('同期済み');toggle(false);bump(x=>x+1)
    }catch(e){show(e instanceof Error?e.message:'同期に失敗しました')}
    finally{lock(false)}
  }
  const btn='rounded-lg px-3 py-2 text-sm bg-teal-700 text-white'
  if(!apiKey || !import.meta.env.VITE_TODO_URL) return null
  return <section className="mx-auto max-w-7xl px-4 py-2 bg-white text-sm text-gray-800">
    <button disabled={busy} className="text-teal-800 font-semibold" onClick={()=>toggle(!open)} aria-expanded={open}>☁ クラウド同期　{busy?'通信中…':status}　{open?'閉じる':'設定'}</button>
    {open&&<fieldset disabled={busy} className="flex flex-wrap gap-3 items-center py-3">
      <p className="w-full">全週のタスク・繰り返し・目標・カテゴリが対象です。設定を閉じると変更を自動送信します。他の端末で編集したら、作業前に受信してください。</p>
      {token?<><button className={btn} onClick={()=>connect(token)}>最新版を受信</button>
        <button className={btn} onClick={async()=>{
          if(!confirm('接続コードを持つ人はタスクの閲覧と変更ができます。自分の端末にのみ貼り付け、使用後は別の文字をコピーしてください。'))return
          try{await navigator.clipboard.writeText(token);show('接続コードをコピーしました')}catch{show('コピーできませんでした。ブラウザの権限を確認してください')}
        }}>他の端末用にコードをコピー</button>
        <a className="underline" href="?view=brief" target="_blank" rel="noreferrer">クラウドの一覧を確認</a>
        <button className="underline" onClick={()=>connect(token,true)}>この端末の内容で上書き</button>
        <button onClick={()=>{localStorage.removeItem(prefix+'key');setToken('');show('この端末のみ')}}>同期を解除</button></>:
        <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();void connect(String(new FormData(e.currentTarget).get('code')).trim())}}>
          <input className="rounded-lg border p-2 text-base" aria-label="接続コード" name="code" type="password" required autoComplete="off" placeholder="本人専用の接続コード"/>
          <button className={btn}>接続して確認</button>
        </form>}
      <p className="w-full text-xs">自分専用のブラウザでのみ接続してください。コードはこのブラウザに保存されます。解除しても端末内のタスクは残ります。</p>
      {read('backup')&&<button onClick={()=>{const old=read('backup');if(old&&confirm('同期を解除して直前の端末の控えを復元しますか？')){localStorage.removeItem(prefix+'key');replace(JSON.parse(old));location.reload()}}}>受信前の控えを復元</button>}
    </fieldset>}
    {!open&&<WorkLog/>}
  </section>
}

type BriefItem={title?:string,completed?:boolean,scheduledDate?:string,dueDate?:string,priority?:string,updatedAt?:string}
export function CloudBrief(){
  const [row,setRow]=useState<Remote>()
  const [message,report]=useState('読み込み中…')
  useEffect(()=>{
    const token=read('key')
    if(!token){report('このブラウザは未接続です');return}
    rpc(token).then(r=>{
      if(!r.data){report('保存データなし');return}
      validate(r.data)
      setRow(r)
    }).catch(()=>report('取得できませんでした'))
  },[])
  return <main className="min-h-screen bg-white text-gray-900 p-5"><div className="max-w-3xl mx-auto">
    <h1 className="font-bold text-xl">戦略TODO ｜ クラウド一覧</h1>
    <p className="text-sm text-gray-600 my-3">閲覧専用　{row?'保存版 '+row.revision:message}</p>
    {row?.data&&<WorkLog cloud={row.data}/>}
    {Object.entries(row?.data||{}).filter(([k])=>k.includes('tasks')).map(([k,v])=>{
      const tasks=JSON.parse(v) as BriefItem[]
      return <section key={k}><h2 className="bg-teal-50 p-3 font-bold">{k.endsWith('recurring-tasks')?'繰り返し':'第'+k.split('week')[1]+'週'} ｜ {tasks.length}件</h2>
      {tasks.map((t,i)=><div key={i} className="border-b py-3">
        <p>{t.completed?'完了':'未チェック'}　{String(t.title||'')}</p>
        <p className="text-sm text-gray-600">{[t.priority,t.scheduledDate&&'予定 '+t.scheduledDate,t.dueDate&&'期限 '+t.dueDate,t.updatedAt&&'更新 '+t.updatedAt].filter(Boolean).join('　')}</p>
      </div>)}</section>
    })}
  </div></main>
}

const logKey='ishihara-worklog'
type Entry={id:string,title:string,created:string,due:string,note:string,minutes:number,started?:string,done?:string}
const day=(t:Date)=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo'}).format(t)
function logs(value:string|null|undefined):Entry[]{
  const data=JSON.parse(value||'[]')
  if(!Array.isArray(data)) throw Error('作業記録を読み込めません')
  return data
}
function elapsed(e:Entry,now:number){
  return e.minutes+(e.started?Math.max(0,now-Date.parse(e.started))/60000:0)
}
function WorkLog({cloud}:{cloud?:Snapshot}){
  const [list,setList]=useState(()=>logs(cloud?cloud[logKey]:localStorage.getItem(logKey)))
  const [title,name]=useState(''),[due,date]=useState(''),[note,memo]=useState('')
  const [error,warn]=useState(''),[now,tick]=useState(Date.now)
  const active=list.find(e=>e.started)
  useEffect(()=>{
    if(cloud)return
    const update=(e:StorageEvent)=>{if(e.key===logKey)setList(logs(e.newValue))}
    window.addEventListener('storage',update)
    const timer=setInterval(()=>tick(Date.now()),15000)
    return ()=>{window.removeEventListener('storage',update);clearInterval(timer)}
  },[cloud])
  function save(next:Entry[]){
    if(cloud)return
    try{
      const current=logs(localStorage.getItem(logKey))
      if(JSON.stringify(list)!==JSON.stringify(current)){setList(current);warn('他のタブで変更されました。内容を確認してください');return}
      localStorage.setItem(logKey,JSON.stringify(next))
      setList(next);tick(Date.now());warn('');name('');date('');memo('')
    }catch{warn('端末に保存できませんでした')}
  }
  function add(start:boolean){
    const label=title.trim()
    if(!label||active&&start)return
    if(list.some(e=>!e.done&&e.title===label)){warn('同じ名前の作業があります。一覧から開始できます');return}
    const at=new Date().toISOString()
    save([{id:crypto.randomUUID(),title:label,created:at,due,note:'',minutes:0,started:start?at:undefined},...list])
  }
  function change(e:Entry,action:'start'|'stop'|'finish'|'reopen'){
    if(action==='start'&&active)return
    const at=new Date()
    const changed={...e,minutes:elapsed(e,+at),started:action==='start'?at.toISOString():undefined,
      done:action==='finish'?at.toISOString():undefined,note:e.started&&note.trim()?note.trim():e.note}
    save([changed,...list.filter(x=>x.id!==e.id)])
  }
  const today=day(new Date(now)),week=new Date(now)
  week.setUTCDate(week.getUTCDate()+7)
  const open=list.filter(e=>!e.done)
  const button='px-3 py-2 rounded-lg font-semibold disabled:opacity-40'
  function item(e:Entry){
    const label=e.done?'完了':e.started?'作業中':e.due&&e.due<today?'期限超過':e.due===today?'今日':e.minutes?'中断中':'未着手'
    return <article key={e.id} className="border-t py-3">
      <div className="flex items-center flex-wrap gap-2">
        <span className="rounded-md px-2 py-1 text-xs font-bold" style={{background:e.done?'#dcfce7':e.started?'#ccfbf1':e.due&&e.due<=today?'#ffe4e6':'#e0e7ff'}}>{label}</span>
        <strong className="break-all">{e.title}</strong>
        <span className="text-xs text-gray-600">{e.due&&'期限 '+e.due+' ・ '}累計 {Math.floor(elapsed(e,now))}分</span>
      </div>
      {e.note&&<p className="my-2 break-words">次の一歩　{e.note}</p>}
      {cloud&&<p>登録 {e.created} {e.started&&'開始 '+e.started} {e.done&&'完了 '+e.done}</p>}
      {!cloud&&<div className="mt-2 flex flex-wrap gap-2">
        {e.started&&<input className="border rounded-lg p-2 text-base flex-1 min-w-0" aria-label="再開メモ" placeholder="次はどこから？" value={note} maxLength={500} onChange={ev=>memo(ev.target.value)}/>}
        {e.done?<button className={button} onClick={()=>change(e,'reopen')}>未完了に戻す</button>:<>
          {e.started?<button className={button+' bg-amber-100'} onClick={()=>change(e,'stop')}>中断</button>:<button className={button+' bg-indigo-100'} disabled={!!active} onClick={()=>change(e,'start')}>{e.minutes?'再開':'開始'}</button>}
          <button className={button+' bg-teal-100'} disabled={!!active&&!e.started} onClick={()=>change(e,'finish')}>完了</button>
        </>}
      </div>}
    </article>
  }
  return <div className="my-3 p-4 rounded-xl border" style={{background:'#f8fafc',color:'#172554'}}>
    <div className="flex justify-between items-center flex-wrap mb-3 gap-2"><h2 className="font-bold text-base">今日の作業ログ</h2>
    <span className="text-sm">進行中 {active?1:0}　7日以内 {open.filter(e=>e.due>=today&&e.due<=day(week)).length}　今月完了 {list.filter(e=>e.done&&day(new Date(e.done)).slice(0,7)===today.slice(0,7)).length}</span></div>
    {!cloud&&!active&&<div className="flex flex-wrap gap-2 mb-3">
      <input value={title} onChange={e=>name(e.target.value)} className="border rounded-lg px-3 py-2 text-base min-w-0 flex-1" style={{flexBasis:210}} placeholder="取り組むことを入力" aria-label="作業名" maxLength={140}/>
      <label className="flex gap-1 items-center">期限<input type="date" className="border p-2 rounded-lg bg-white" value={due} onChange={e=>date(e.target.value)}/></label>
      <button disabled={!title.trim()} className={button+' bg-indigo-100'} onClick={()=>add(false)}>あとでやる</button>
      <button disabled={!title.trim()} className={button+' text-white'} style={{background:'#0f766e'}} onClick={()=>add(true)}>今から開始</button>
    </div>}
    {error&&<p role="alert">{error}</p>}
    {active&&item(active)}
    {open.filter(e=>!e.started).sort((a,b)=>(a.due||'z').localeCompare(b.due||'z')).map(item)}
    {list.some(e=>e.done)&&(cloud?list.filter(e=>e.done).map(item):<details><summary>完了した作業</summary>{list.filter(e=>e.done).map(item)}</details>)}
    {!cloud&&<p className="text-xs text-gray-600">週別タスクとは別の記録です。端末を切り替える前にクラウドの保存を確認してください。</p>}
  </div>
}