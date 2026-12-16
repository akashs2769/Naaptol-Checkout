if(!customElements.get('naaptol-cod')) customElements.define('naaptol-cod',class extends HTMLElement {
  connectedCallback(){
    this.onclick=event=>{
      if(event.target.matches('.nc-buy')) this.openCheckout(event.target)
    }
  }
  async openCheckout(button){
    button.disabled=true
    let items
    try{
      if(this.dataset.product){
        const scope=this.closest('.shopify-section')||document
        const form=scope.querySelector('form[action*="/cart/add"]')
        const id=form?.elements.namedItem('id')?.value||new URL(location.href).searchParams.get('variant')||this.dataset.variant
        const v=JSON.parse(this.querySelector('script').textContent).find(x=>String(x.id)===id)
        if(!v?.available||form?.elements.namedItem('selling_plan')?.value) throw Error()
        items=[{id,quantity:Number(form?.elements.namedItem('quantity')?.value||1),title:v.name,price:v.price}]
      }else{
        const cart=await (await fetch(Shopify.routes.root+'cart.js',{cache:'no-store'})).json()
        if(cart.currency!=='INR'||cart.items.some(i=>i.selling_plan_allocation||Object.keys(i.properties||{}).length)) throw Error()
        items=cart.items.map(i=>({id:String(i.variant_id),quantity:i.quantity,title:i.title,price:i.original_price}))
      }
      if(!items.length||items.some(i=>i.quantity>20)) throw Error()
    }catch{
      button.textContent='COD unavailable • Check your selection'
      return
    }finally{button.disabled=false}
    const key='nc:'+this.dataset.product+':'+items.map(i=>i.id).join('-')
    let id=crypto.randomUUID()
    try{
      const saved=JSON.parse(localStorage.getItem(key))
      if(saved?.expires>Date.now()) id=saved.id
      localStorage.setItem(key,JSON.stringify({id,expires:Date.now()+86400000}))
    }catch{}
    const modal=document.createElement('dialog')
    modal.className='nc-sheet'
    modal.setAttribute('aria-label','Cash on delivery')
    modal.innerHTML=`
    <header><strong>Cash on delivery</strong><button type="button" aria-label="Close">×</button></header>
    <form>
      <section></section>
      <h3>Delivery details</h3>
      <small>We save your mobile number and checkout details as you type so our store can help recover unfinished orders.</small>
      <label>Mobile number (+91)<input name="phone" type="tel" inputmode="numeric" autocomplete="tel-national" pattern="[6-9][0-9]{9}" maxlength="10" required></label>
      <label>Full name<input name="name" autocomplete="name" required></label>
      <label>House number, street and area<input name="address1" autocomplete="address-line1" required></label>
      <label>Landmark (optional)<input name="address2" autocomplete="address-line2"></label>
      <div class="nc-pair"><label>PIN code<input name="zip" inputmode="numeric" pattern="[1-9][0-9]{5}" maxlength="6" autocomplete="postal-code" required></label>
      <label>City<input name="city" autocomplete="address-level2" required></label></div>
      <label>State or union territory<input name="province" autocomplete="address-level1" required></label>
      <details><summary>Discount code or delivery note</summary>
      <label>Discount code<input name="code"></label><label>Note to seller<input name="note"></label></details>
      <footer><div role="status"></div><button class="nc-buy">Review order</button></footer>
    </form>`
    this.append(modal)
    const $=selector=>modal.querySelector(selector)
    const form=$('form'),status=$('[role=status]'),submit=$('.nc-buy')
    const rupees=n=>Number(n).toLocaleString('en-IN',{style:'currency',currency:'INR'})
    let timer,amount,working=false,seq=Date.now(),queue=Promise.resolve()
    function draw(){
      $('section').replaceChildren()
      for(const item of items){
        const row=document.createElement('div')
        row.className='nc-line'
        row.innerHTML='<span></span><button type="button" aria-label="Decrease">−</button><b></b><button type="button" aria-label="Increase">+</button>'
        row.querySelector('span').textContent=item.title+' · '+rupees(item.price*item.quantity/100)
        row.querySelector('b').textContent=item.quantity
        row.querySelectorAll('button').forEach((btn,i)=>{
          btn.disabled=i?item.quantity>=20:item.quantity<=1
          btn.onclick=()=>{item.quantity+=i?1:-1;draw();change()}
        })
        $('section').append(row)
      }
      $('section').append('Free delivery · Subtotal '+rupees(items.reduce((a,i)=>a+i.price*i.quantity,0)/100))
    }
    function request(action){
      const body=JSON.stringify({...Object.fromEntries(new FormData(form)),items:items.map(({id,quantity})=>({id,quantity})),id,seq:++seq,amount})
      const result=queue.then(async()=>{
        const response=await fetch('/apps/naaptol/'+action,{method:'POST',body,keepalive:true,headers:{'Content-Type':'application/json'}})
        const data=await response.json()
        if(!response.ok||data.error) throw Error(data.error||'Please retry.')
        return data
      })
      queue=result.catch(()=>{})
      return result
    }
    function save(){
      clearTimeout(timer)
      timer=null
      if(!working&&form.elements.phone.validity.valid) request('save').catch(()=>{})
    }
    function change(){
      clearTimeout(timer)
      amount=null
      status.textContent=''
      submit.textContent='Review order'
      timer=setTimeout(save,900)
    }
    function flush(){if(timer) save()}
    form.oninput=change
    form.onsubmit=async event=>{
      event.preventDefault()
      if(working) return
      clearTimeout(timer)
      timer=null
      working=true
      status.textContent='Checking your order…'
      try{
        const pending=request(amount?'place':'review')
        form.inert=true
        const data=await pending
        if(data.order){
          form.replaceChildren()
          const heading=document.createElement('h3')
          heading.textContent='Order confirmed · '+data.order
          form.append(heading,'Thank you! Please pay on delivery.')
          try{localStorage.removeItem(key)}catch{}
          return
        }
        if(!data.amount) throw Error('Please retry.')
        amount=data.amount
        status.textContent='Discount '+rupees(data.discount)+' · Pay on delivery '+rupees(amount)
        submit.textContent='Place COD order · '+rupees(amount)
      }catch(e){status.textContent=e.message}
      finally{working=false;form.inert=false}
    }
    $('header button').onclick=()=>{if(!working) modal.close()}
    modal.oncancel=e=>{if(working)e.preventDefault()}
    window.addEventListener('pagehide',flush)
    modal.onclose=()=>{flush();window.removeEventListener('pagehide',flush);modal.remove()}
    draw()
    modal.showModal()
  }
})
