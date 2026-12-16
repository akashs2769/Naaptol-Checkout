import {createServer} from 'node:http'
import {checkout,signed,Problem} from './checkout.js'

const {SHOP,CLIENT_ID,CLIENT_SECRET,PORT=3000,DB_PATH='checkout.sqlite',IDLE_MINUTES='15'}=process.env
if(!/^[a-z0-9-]+\.myshopify\.com$/.test(SHOP)||!CLIENT_ID||!CLIENT_SECRET||!(+IDLE_MINUTES>=1&&+IDLE_MINUTES<=1440))
  throw Error('Check shop, client credentials and idle minutes')
process.umask(0o077)
let token,until=0
async function graphql(query,variables){
  if(Date.now()>=until){
    const res=await fetch('https://'+SHOP+'/admin/oauth/access_token',{method:'POST',signal:AbortSignal.timeout(10000),
      body:new URLSearchParams({grant_type:'client_credentials',client_id:CLIENT_ID,client_secret:CLIENT_SECRET})})
    const data=await res.json()
    if(!res.ok||!data.access_token) throw Error('Authentication failed')
    token=data.access_token
    until=Date.now()+(data.expires_in-120)*1000
  }
  const res=await fetch('https://'+SHOP+'/admin/api/2026-07/graphql.json',{
    method:'POST',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json','X-Shopify-Access-Token':token},
    body:JSON.stringify({query,variables})})
  if(res.status===401) until=0
  const json=await res.json()
  if(!res.ok||json.errors||!json.data){
    console.error('Admin API',res.status,json.errors?.map(e=>e.extensions?.code))
    throw Error('Shopify unavailable')
  }
  const payload=Object.values(json.data)[0]
  if(!payload) throw Error('Missing resource')
  if(payload.userErrors?.length){
    console.error('Shopify validation',payload.userErrors.map(e=>e.field))
    throw new Problem('Shopify could not accept this checkout. Check the address, stock and discount.')
  }
  return payload.draftOrder||payload
}
const fields='draftOrder{id totalPriceSet{shopMoney{amount currencyCode}} totalDiscountsSet{shopMoney{amount}}} userErrors{field message}'
const service=checkout(DB_PATH,{
  async stock(items){
    const nodes=await graphql(`query($ids:[ID!]!){nodes(ids:$ids){... on ProductVariant{
      availableForSale inventoryPolicy inventoryQuantity requiresComponents product{status publishedAt}
    }}}`,{ids:items.map(i=>i.variantId)})
    nodes.forEach((v,i)=>{
      if(!v?.availableForSale||v.requiresComponents||v.product.status!=='ACTIVE'||!v.product.publishedAt||
        (v.inventoryPolicy==='DENY'&&v.inventoryQuantity!==null&&v.inventoryQuantity<items[i].quantity))
        throw new Problem('Item unavailable. Please check the quantity.')
    })
  },
  read:id=>graphql('query($id:ID!){draftOrder(id:$id){order{name}}}',{id}),
  write:(id,input)=>graphql(id?
    `mutation($id:ID!,$input:DraftOrderInput!){draftOrderUpdate(id:$id,input:$input){${fields}}}`:
    `mutation($input:DraftOrderInput!){draftOrderCreate(input:$input){${fields}}}`,{id,input}),
  complete:id=>graphql('mutation($id:ID!){draftOrderComplete(id:$id,paymentPending:true){draftOrder{order{name}} userErrors{field message}}}',{id})
},Number(IDLE_MINUTES)*60000)
const limits=new Map()
setInterval(()=>limits.clear(),60000)
setInterval(()=>service.sweep().catch(()=>console.error('Check database')),30000)
createServer(async(req,res)=>{
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data))}
  try{
    const url=new URL(req.url,'https://localhost')
    if(req.method==='GET'&&url.pathname==='/') return send(200,{app:'Naaptol Checkout',setup:'Add Naaptol COD in the theme editor on product and cart pages.'})
    const action=url.pathname.match(/^\/proxy\/(save|review|place)$/)?.[1]
    if(req.method!=='POST'||!action||!signed(req.url,CLIENT_SECRET)||url.searchParams.get('shop')!==SHOP||
      !req.headers['content-type']?.startsWith('application/json')) return send(403,{error:'Access denied'})
    const ip=req.headers['x-forwarded-for']?.split(',').at(-1)||req.socket.remoteAddress
    limits.set(ip,(limits.get(ip)||0)+1)
    if(limits.get(ip)>100) return send(429,{error:'Please wait a minute.'})
    let raw=''
    req.setEncoding('utf8')
    for await(const chunk of req){raw+=chunk;if(raw.length>12000)return send(413,{error:'Cart too large.'})}
    const body=JSON.parse(raw)
    send(200,await service.run(body.id,action,body))
  }catch(e){
    if(e instanceof Problem) return send(422,{error:e.message})
    console.error('Checkout failed',e.name)
    send(503,{error:'Unable to confirm. Retry with this form or contact the store.'})
  }
}).listen(Number(PORT))
