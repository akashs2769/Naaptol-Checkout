from playwright.sync_api import sync_playwright
import json
with sync_playwright() as p:
 browser=p.chromium.launch()
 for width in [360,1280]:
  page=browser.new_page(viewport={'width':width,'height':740})
  page.on('pageerror',lambda x:print(x))
  calls=[]
  def handle(r):
   if r.request.method=='POST':
    calls.append(r.request.url.split('/')[-1])
    r.fulfill(json={'save':{'saved':True},'review':{'amount':'998','discount':'0'},'place':{'order':'#12'}}[calls[-1]])
   else:r.fulfill(content_type='text/html',body='<naaptol-cod data-product="11" data-variant="42" style="--nc:#006557"><button class="nc-buy">Buy</button><script type="application/json">[{"id":42,"available":true,"name":"Sample product","price":49900}]</script></naaptol-cod>')
  page.route('**/*',handle)
  page.goto('https://example.com')
  page.add_style_tag(path='extensions/naaptol/assets/cod.css')
  page.add_script_tag(path='extensions/naaptol/assets/cod.js')
  page.set_default_timeout(3000)
  page.click('button')
  page.click('[aria-label=Increase]')
  for k,v in dict(phone='9876543210',name='Test User',address1='Test Road',city='Mumbai',province='Maharashtra',zip='400001').items():page.fill('[name='+k+']',v)
  page.wait_for_timeout(1100)
  assert page.locator('dialog').evaluate('e=>e.scrollWidth<=e.clientWidth')
  page.click('footer button')
  page.get_by_text('Place COD order',exact=False).click()
  page.wait_for_selector('text=Order confirmed')
  assert calls==['save','review','place'],calls
  print(width,calls)
