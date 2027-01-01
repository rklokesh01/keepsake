import os,subprocess,time,tempfile,json,urllib.request as U
from playwright.sync_api import sync_playwright
B='http://127.0.0.1:8123';srv=subprocess.Popen(['node','mock.mjs']);time.sleep(1)
st=lambda:json.load(U.urlopen(B+'/_state'))
def ok(c,m):print('PASS' if c else 'FAIL',m)
try:
  with sync_playwright() as p:
    E=os.environ['WORK']+'/extt'
    x=p.chromium.launch_persistent_context(tempfile.mkdtemp(),headless=True,channel='chromium',viewport={'width':1360,'height':860},args=[f'--disable-extensions-except={E}',f'--load-extension={E}','--no-proxy-server','--host-resolver-rules=MAP *.test 127.0.0.1'])
    x.set_default_timeout(12000);x.route('https://api.github.com/**',lambda r:r.fulfill(response=r.fetch(url=r.request.url.replace('https://api.github.com',B))));x.route('https://raw.githubusercontent.com/**',lambda r:r.abort())
    a=x.new_page();errs=[];a.on('console',lambda m:m.type=='error' and errs.append(m.text));a.on('pageerror',lambda e:errs.append(str(e)))
    a.goto(B+'/me/library/');a.click('main .btn.main');a.fill('#dialog input >> nth=0','me/library');a.fill('#dialog input >> nth=1','good');a.click('#dialog .btn.main');a.wait_for_selector('.adder')
    a.set_input_files('.adder input[type=file]',['img/clip.webm']);a.locator('.cell[data-id]').wait_for();a.locator('#status',has_text='Saved').wait_for();a.wait_for_timeout(1500)
    b=list(st()['lib']['blocks'].values())[0];ok(b['type']=='clip' and b['clip'].endswith('.webm') and b['w']==640 and b.get('thumb'),'upload a clip, with cover '+str(len(st()['files']))+' files')
    a.set_input_files('.adder input[type=file]',['img/huge.webm']);a.locator('#toast',has_text='over 25 MB').wait_for();ok(True,'too-big upload explained')
    a.reload();a.locator('.cell[data-id]').wait_for();a.hover('.cell[data-id] .sq');a.wait_for_selector('.preview.on');a.wait_for_timeout(300);a.screenshot(path='chover.png');ok(True,'plays on hover');a.mouse.move(5,5);a.wait_for_timeout(200);ok(a.locator('.preview').count()==0,'stops after')
    a.click('.cell[data-id]');a.wait_for_timeout(1200);ok(a.locator('.stage video').evaluate('v=>v.currentTime>0&&!v.error'),'plays when opened');a.screenshot(path='copen.png')
    a.click('text=Delete block');a.click('text=Click again to delete');a.wait_for_timeout(2500);ok(not st()['files'],'delete removes clip and cover')
    sw=x.service_workers[0];o=x.new_page();o.goto(f"chrome-extension://{sw.url.split('/')[2]}/options.html");o.evaluate("b=>chrome.runtime.sendMessage({type:'connect',cfg:{owner:'me',repo:'library',token:'good',api:b}})",B)
    sv=lambda s:o.evaluate("s=>chrome.runtime.sendMessage({type:'save',item:{kind:'image',named:true,title:'pin',urls:['http://127.0.0.1:8123/img/cover.png'],source:s}})",s)
    print(sv('http://in.pins.test:8123/pin/1/'),) ;b=list(st()['lib']['blocks'].values())[-1];ok(b['type']=='clip' and b['clip'].startswith('media/') and b.get('thumb'),'pinterest video saved as clip')
    sv('http://in.pins.test:8123/pin/still/');b=list(st()['lib']['blocks'].values())[-1];ok(b['type']=='image','pinterest image stays an image')
    sv('http://in.pins.test:8123/pin/huge/');b=list(st()['lib']['blocks'].values())[-1];ok(b['type']=='clip' and b['clip'].startswith('http') and b.get('thumb'),'big clip plays from its site')
    o.evaluate("""async b=>{const {Store}=await import('./shared/store.js');await new Store({owner:'me',repo:'library',token:'good',api:b}).commit([{do:'add',in:'blocks',id:'old',value:{type:'link',title:'t',tags:['k'],channels:[],created:1,source:'http://in.pins.test:8123/pin/1/',src:'media/old.webp',thumb:'media/thumbs/old.webp',w:5,h:5}}],[{path:'media/old.webp',blob:new Blob(['x'])},{path:'media/thumbs/old.webp',blob:new Blob(['x'])}])}""",B)
    sw.evaluate("chrome.runtime.onInstalled.dispatch({reason:'update'})");o.wait_for_timeout(3500);b=st()['lib']['blocks']['old'];ok(b['type']=='clip' and b['tags']==['k'] and b['clip'] in st()['files'],'existing still upgraded to a clip')
    print('errors',[e for e in errs if 'raw' not in e and 'ERR_FAILED' not in e])
finally: srv.kill()
