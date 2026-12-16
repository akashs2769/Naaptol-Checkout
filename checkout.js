import {DatabaseSync} from 'node:sqlite'
import {createHmac,timingSafeEqual,createHash} from 'node:crypto'

export function signed(url, secret, now=Date.now()){
  const p=new URL(url,'https://localhost').searchParams
  const signature=p.get('signature')||''
  if(!/^[a-f0-9]{64}$/.test(signature)||!(Math.abs(now/1000-Number(p.get('timestamp')))<300)) return false
  p.delete('signature')
  const message=[...new Set(p.keys())].map(k=>k+'='+p.getAll(k).join(',')).sort().join('')
  return timingSafeEqual(Buffer.from(signature,'hex'),createHmac('sha256',secret).update(message).digest())
}

export class Problem extends Error {}
export function normalize(b,final){
  const data={}
  for(const key of ['name','phone','address1','address2','city','province','zip','note','code']){
    data[key]=String(b[key]??'').trim()
    if(data[key].length>(key==='note'?500:150)) throw new Problem('Please shorten '+key)
  }
  if(!/^[6-9]\d{9}$/.test(data.phone)) throw new Problem('Enter your 10-digit mobile number.')
  if(final && (!data.name||!data.address1||!data.city||!data.province||!(/^[1-9]\d{5}$/).test(data.zip)))
    throw new Problem('Complete the delivery address and PIN.')
  if(!Array.isArray(b.items)||!b.items.length||b.items.length>20) throw new Problem('Check your cart.')
  const ids=new Set()
  data.items=b.items.map(({id,quantity})=>{
    if(typeof id!=='string'||!/^\d{1,18}$/.test(id)||ids.has(id)||!Number.isInteger(quantity)||quantity<1||quantity>20)
      throw new Problem('Invalid item or quantity.')
    ids.add(id)
    return {variantId:'gid://shopify/ProductVariant/'+id,quantity}
  })
  return data
}

export function checkout(file,api,delay=15*60000,clock=Date.now){
  const db=new DatabaseSync(file)
  db.exec(`PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS sessions(
      id TEXT PRIMARY KEY, body TEXT, due INTEGER, draft TEXT, result TEXT, updated INTEGER, seq INTEGER, uncertain INTEGER DEFAULT 0
    )`)
  const busy=new Set()
  const get=id=>db.prepare('SELECT * FROM sessions WHERE id=?').get(id)
  async function run(id,action,b){
    if(!/^[a-f0-9-]{36}$/.test(id)||busy.has(id)) throw new Problem('Checkout busy. Please retry.')
    busy.add(id)
    try{
      let row=get(id)
      if(row?.result) return JSON.parse(row.result)
      if(row?.uncertain) throw new Problem('Draft creation needs store review. Please contact support.')
      if(action==='idle'){
        if(!row?.due||row.due>clock()) return
        db.prepare('UPDATE sessions SET due=NULL WHERE id=?').run(id)
        b=JSON.parse(row.body)
      }
      if(!Number.isSafeInteger(b.seq)||b.seq<1) throw new Problem('Invalid request.')
      if(row && b.seq<row.seq) throw new Problem('Checkout changed. Review again.')
      const d=normalize(b,action==='review'||action==='place')
      if(action!=='idle'){
        db.prepare(`INSERT INTO sessions(id,body,due,updated,seq) VALUES(?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET body=excluded.body,due=excluded.due,updated=excluded.updated,seq=excluded.seq`)
          .run(id,JSON.stringify({...d,items:b.items.map(({id,quantity})=>({id,quantity})),seq:b.seq}),clock()+delay,clock(),b.seq)
        row=get(id)
      }
      if(action==='save') return {saved:true}
      function finish(order){
        const result={order:order.name}
        db.prepare('UPDATE sessions SET result=?,body=NULL,due=NULL,updated=? WHERE id=?').run(JSON.stringify(result),clock(),id)
        return result
      }
      if(row.draft){
        const existing=await api.read(row.draft)
        if(existing.order) return finish(existing.order)
      }
      await api.stock(d.items)
      const parts=d.name.split(/\s+/)
      const address={lastName:parts.pop(),firstName:parts.join(' '),phone:'+91'+d.phone,
        countryCode:'IN',address1:d.address1,address2:d.address2,city:d.city,province:d.province,zip:d.zip}
      const idle=action==='idle'
      const input={lineItems:d.items,phone:address.phone,note:d.note,discountCodes:d.code?[d.code]:[],
        shippingLine:{title:'Free delivery',priceWithCurrency:{amount:'0',currencyCode:'INR'}},
        tags:['Naaptol','COD','NC-'+createHash('sha256').update(id).digest('hex').slice(0,20),idle?'Abandoned':'Checkout'],
        shippingAddress:idle&&!(d.name&&d.address1&&d.city&&d.province&&d.zip)?{countryCode:'IN',phone:address.phone}:address,
        customAttributes:Object.entries(address).filter(([,v])=>v).map(([key,value])=>({key,value}))}
      if(!row.draft) db.prepare('UPDATE sessions SET uncertain=1 WHERE id=?').run(id)
      let draft
      try {draft=await api.write(row.draft,input)}
      catch(e){
        if(e instanceof Problem) db.prepare('UPDATE sessions SET uncertain=0 WHERE id=?').run(id)
        throw e
      }
      db.prepare('UPDATE sessions SET draft=?,uncertain=0 WHERE id=?').run(draft.id,id)
      if(idle) return
      const money=draft.totalPriceSet.shopMoney
      if(money.currencyCode!=='INR'||!(Number(money.amount)>0)) throw new Problem('COD unavailable for this total.')
      if(action==='review'||money.amount!==b.amount) return {amount:money.amount,discount:draft.totalDiscountsSet.shopMoney.amount}
      const completed=await api.complete(draft.id)
      if(!completed.order) throw Error('pending confirmation')
      return finish(completed.order)
    } finally {busy.delete(id)}
  }
  async function sweep(){
    for(const {id} of db.prepare('SELECT id FROM sessions WHERE due<=? AND uncertain=0 LIMIT 30').all(clock())){
      try{await run(id,'idle')}catch{
        console.error('Check abandoned draft',createHash('sha256').update(id).digest('hex').slice(0,20))
        db.prepare('UPDATE sessions SET due=? WHERE id=? AND due IS NULL AND result IS NULL').run(clock()+300000,id)
      }
    }
    db.prepare('DELETE FROM sessions WHERE updated<?').run(clock()-7*86400000)
  }
  return {run,sweep,get}
}
