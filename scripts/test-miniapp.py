# Browser-only fixtures: API requests are intercepted; no live account is changed.
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

base=os.environ.get('MINIAPP_TEST_URL','http://127.0.0.1:8787').rstrip('/')
artifacts=Path(os.environ.get('MINIAPP_TEST_ARTIFACTS','/tmp/coc-miniapp-browser'))
artifacts.mkdir(parents=True,exist_ok=True)
state={'user':{'firstName':'Николай'},'linked':True,'accounts':[{'tag':'#G0VYC2RQ8','name':'Boze_menUA','verified':True,'preferred':True}],'tagPreview':'Boze_menUA','player':{'name':'Boze_menUA','tag':'#G0VYC2RQ8','townHallLevel':13,'trophies':2840,'expLevel':163,'clan':{'name':'Мегаполис'}},'groups':[{'clan_name':'Мегаполис','outcome':'ok','checked_at':1794344200}],'notice':None}
with sync_playwright() as p:
 chromium=os.environ.get('MINIAPP_CHROMIUM_PATH', '/usr/bin/chromium' if Path('/usr/bin/chromium').exists() else None)
 browser=p.chromium.launch(executable_path=chromium,headless=True,args=['--no-sandbox'])
 page=browser.new_page(viewport={'width':390,'height':844},device_scale_factor=1)
 errors=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 page.route('https://telegram.org/js/telegram-web-app.js',lambda route:route.fulfill(content_type='text/javascript',body="window.Telegram={WebApp:{initData:'browser-fixture',ready(){},expand(){},setHeaderColor(){},setBackgroundColor(){},setBottomBarColor(){}}};"))
 requests=[]
 def api(route):
  path=route.request.url.split('/api/')[1]
  requests.append(path)
  if path=='leader':
   route.fulfill(content_type='application/json',body=json.dumps({'clan':'Мегаполис','checkedAt':1794344200,'members':[{'name':'Other','tag':'#Q2Y','account':'unverified','presence':'unknown'}]}))
   return
  if path=='unlink':
   assert route.request.post_data_json == {'confirm':True,'tag':'#G0VYC2RQ8'}
   state.update({'linked':False,'player':None,'groups':[],'accounts':[]})
  elif path=='link':
   state.update({'linked':True,'accounts':[{'tag':'#G0VYC2RQ8','name':'Boze_menUA','verified':True,'preferred':True}],'player':{'name':'Boze_menUA','tag':'#G0VYC2RQ8','townHallLevel':13,'expLevel':163,'trophies':2840,'clan':{'name':'Мегаполис'}},'result':{'updated':1}})
  route.fulfill(content_type='application/json',body=json.dumps(state))
 page.route('**/api/**',api)
 page.goto(base+'/app/?tab=settings')
 expect(page.locator('#view-settings')).to_be_visible()
 expect(page.locator('.brand-mark')).to_have_css('color', 'rgb(126, 157, 255)')
 page.locator('[data-tab="profile"]').click()
 page.locator('#player-name').wait_for(state='visible')
 assert page.locator('#player-name').inner_text()=='Boze_menUA'
 assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
 page.screenshot(path=str(artifacts/'miniapp-profile.png'),full_page=True)
 page.locator('[data-tab="sync"]').click()
 assert page.get_by_text('Тег соответствует игровому нику').is_visible()
 assert not page.locator('button').filter(has_text='Обновить всех').count()
 page.screenshot(path=str(artifacts/'miniapp-sync.png'),full_page=True)
 page.locator('[data-tab="settings"]').click()
 assert not page.locator('#sync-toggle').count()
 expect(page.locator('#view-settings footer')).to_contain_text('BozemenOfficial')
 page.locator('#add-account').click()
 expect(page.locator('#settings-form #player-token')).to_be_visible()
 page.locator('#language').select_option('en')
 expect(page.get_by_role('heading',name='Settings')).to_be_visible()
 page.reload()
 page.locator('[data-tab="settings"]').click()
 expect(page.locator('#language')).to_have_value('en')
 page.locator('#language').select_option('ru')
 page.locator('[data-tab="leader"]').click()
 page.locator('#leader-clan').fill('#Q0Y')
 page.locator('#leader-account').select_option('#G0VYC2RQ8')
 page.locator('#leader-form button[type="submit"]').click()
 expect(page.locator('#leader-roster')).to_contain_text('Неизвестно')
 page.locator('[data-tab="settings"]').click()
 page.screenshot(path=str(artifacts/'miniapp-settings.png'),full_page=True)
 page.locator('#account-list').get_by_role('button',name='Отвязать').click();page.locator('#cancel-unlink').click()
 expect(page.locator('#account-list')).to_contain_text('Boze_menUA')
 page.locator('#account-list').get_by_role('button',name='Отвязать').click();page.locator('#confirm-unlink').click()
 page.locator('#onboarding').wait_for(state='visible')
 page.screenshot(path=str(artifacts/'miniapp-onboarding.png'),full_page=True)
 page.locator('#player-tag').fill('#G0VYC2RQ8')
 page.locator('#player-token').fill('VALID123')
 page.locator('#link-form button').click()
 assert page.locator('#player-token').input_value()==''
 page.locator('#player-name').wait_for(state='visible')
 assert 'sync' not in requests
 # Hostile names are text, never HTML.
 state['player']['name']='<img src=x onerror=alert(1)>'
 page.locator('#refresh-profile').click()
 expect(page.locator("#player-name")).to_have_text("<img src=x onerror=alert(1)>")
 assert page.locator('#player-name img').count()==0
 assert not errors, errors
 guest=browser.new_page(viewport={'width':320,'height':700})
 guest.route('https://telegram.org/js/telegram-web-app.js',lambda route:route.fulfill(content_type='text/javascript',body=''))
 guest.goto(base+'/app/')
 guest.locator('#gate').wait_for(state='visible')
 assert guest.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
 assert not guest.locator('#content').is_visible()
 browser.close()
 print('Browser checks passed: mobile layout, profile, navigation, language persistence, leader roster, confirmed unlink, relink, no member force-sync, XSS-safe names, Telegram-only entry.')
