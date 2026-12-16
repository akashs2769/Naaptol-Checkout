import test from 'node:test'
import assert from 'node:assert/strict'
import {createHmac,randomUUID} from 'node:crypto'
import {checkout,signed,normalize} from './checkout.js'
const id=randomUUID()
const b={seq:1,items:[{id:'42',quantity:2}],phone:'9876543210',name:'A Test',address1:'Test Road',city:'Mumbai',province:'Maharashtra',zip:'400001'}
function fixture(){
  let time=100,order
  const writes=[]
  const api={
    stock:async()=>{},read:async()=>({order}),
    write:async(key,input)=>{
      writes.push({key,input})
      return {id:'draft',totalPriceSet:{shopMoney:{amount:'900',currencyCode:'INR'}},totalDiscountsSet:{shopMoney:{amount:'0'}}}
    },
    complete:async()=>({order:order={name:'#1'}})
  }
  return {service:checkout(':memory:',api,10,()=>time),api,writes,tick:()=>time+=11}
}
test('save, reset inactivity, create one draft, resume and complete once',async()=>{
  const {service:s,api,writes,tick}=fixture()
  await s.run(id,'save',{...b,name:'',zip:''})
  tick()
  await s.run(id,'save',{...b,seq:2,name:''})
  await s.sweep()
  assert.equal(writes.length,0)
  tick()
  await s.sweep()
  await s.sweep()
  assert.equal(writes.length,1)
  assert.ok(writes[0].input.tags.includes('Abandoned'))
  assert.equal(writes[0].input.phone,'+91'+b.phone)
  await assert.rejects(s.run(id,'save',b))
  assert.equal((await s.run(id,'review',{...b,seq:3})).amount,'900')
  assert.equal(writes[1].key,'draft')
  assert.equal((await s.run(id,'place',{...b,seq:4,amount:'1'})).amount,'900')
  const place=()=>s.run(id,'place',{...b,seq:5,amount:'900'})
  const first=place()
  await assert.rejects(place())
  assert.equal((await first).order,'#1')
  api.complete=()=>assert.fail()
  assert.equal((await place()).order,'#1')
  assert.equal(s.get(id).body,null)
  tick()
  await s.sweep()
  assert.equal(writes.length,4)
})
test('unknown create outcome prevents duplicate draft',async()=>{
  const {service,api}=fixture()
  api.write=async()=>{throw Error('timeout')}
  await assert.rejects(service.run(id,'review',b),/timeout/)
  await assert.rejects(service.run(id,'review',b),/store review/)
})
test('reconcile lost completion response',async()=>{
  const {service,api}=fixture()
  const complete=api.complete
  api.complete=async()=>{await complete();throw Error('timeout')}
  await assert.rejects(service.run(id,'place',{...b,amount:'900'}))
  assert.equal((await service.run(id,'place',{...b,amount:'900'})).order,'#1')
})
test('validation',()=>{
  for(const bad of [{phone:'1'},{zip:''},{items:[]},{items:[{id:'42',quantity:-1}]}]) assert.throws(()=>normalize({...b,...bad},true))
})
test('proxy HMAC and freshness',()=>{
  const sig=createHmac('sha256','secret').update('shop=testtimestamp=100').digest('hex')
  const url='/?timestamp=100&shop=test&signature='+sig
  assert.ok(signed(url,'secret',100000))
  assert.ok(!signed(url+'a','secret',100000))
  assert.ok(!signed(url,'secret',500000))
})
