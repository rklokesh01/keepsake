import os,json,glob,time,urllib.request as U,subprocess,tempfile
from playwright.sync_api import sync_playwright
B='http://127.0.0.1:8123'
st=lambda:json.load(U.urlopen(B+'/_state'))
srv=subprocess.Popen(['node','mock.mjs']);time.sleep(1)
def ok(c,m): print('PASS' if c else 'FAIL',m)
try:
  with sync_playwright() as p:
    E=os.environ['REPO']+'/extension'
    ctx=p.chromium.launch_persistent_context(tempfile.mkdtemp(),headless=True,bypass_csp=True,channel='chromium',args=[f'--disable-extensions-except={E}',f'--load-extension={E}','--no-proxy-server'],viewport={'width':1360,'height':860}); ctx.set_default_timeout(8000)
    def api(r):
        q=r.request; x=r.fetch(url=q.url.replace('https://api.github.com',B)); r.fulfill(response=x)
    ctx.route('https://api.github.com/**',api)
    ctx.route('https://raw.githubusercontent.com/**',lambda r:r.abort())
    pg=ctx.new_page(); errs=[]
    pg.on('pageerror',lambda e:errs.append(str(e))); pg.on('console',lambda m:m.type=='error' and errs.append(m.text))
    S=B+'/me/library/'
    pg.goto(S); pg.wait_for_selector('.empty'); ok(pg.locator('.adder').count()==0,'visitor is read-only')
    pg.click('main .btn.main'); pg.fill('#dialog input >> nth=0','me/library'); pg.fill('#dialog input >> nth=1','bad'); pg.click('#dialog .btn.main')
    pg.wait_for_selector('text=rejected the token'); ok(True,'bad token explained')
    pg.fill('#dialog input >> nth=1','good'); pg.click('#dialog .btn.main'); pg.wait_for_selector('.adder'); ok('Set up library' in st()['commits'],'connect writes setup commit')
    def saved(): pg.wait_for_timeout(100); pg.wait_for_function("document.querySelector('#status').textContent==='Saved'",timeout=20000)
    def chan(name,note=''):
        pg.click('#top >> text=New channel'); pg.fill('#dialog input',name); pg.fill('#dialog textarea',note); pg.click('#dialog .btn.main')
    for n in ['Interface shots','Posters','Colour']: chan(n)
    pg.set_input_files('.adder input[type=file]',sorted(glob.glob('img/*.png'))); pg.wait_for_function("document.querySelectorAll('.cell[data-id]').length===20",timeout=60000); saved()
    s=st(); ok(len(s['files'])==40 and len(s['lib']['blocks'])==20,f"20 images bulk added in {len(s['commits'])} commits"); big=[b for b in s['lib']['blocks'].values() if b['w']==2400]; ok(len(big)>0,'large images handled')
    # channel nest
    pg.click('.chan >> text=Posters'); pg.click('text=New channel inside'); pg.fill('#dialog input','Jazz'); pg.click('#dialog .btn.main'); pg.wait_for_selector('.chan >> text=Jazz')
    pg.click('.crumbs a >> nth=0')
    # details
    pg.click('.cell[data-id] >> text=Poster for a jazz night'); pg.fill('.title','Poster, jazz night'); pg.fill('.side textarea','Love the spacing between the bars.')
    pg.fill('.side input[list]','Poster, geometric'); pg.press('.side input[list]','Enter'); pg.fill('.pick input','jazz'); pg.press('.pick input','Enter'); pg.fill('.pick input',''); pg.wait_for_timeout(300); pg.screenshot(path='detail.png')
    pg.click('.stage >> text=Close'); saved(); b=[b for b in st()['lib']['blocks'].values() if b['title']=='Poster, jazz night'][0]
    ok(b['tags']==['poster','geometric'] and len(b['channels'])==1 and 'spacing' in b['note'],'rename, note, tags, channel persist')
    # moving between blocks
    T=lambda:pg.input_value('.side .title')
    pg.click('.cell[data-id] >> nth=0'); a=T(); ok(pg.locator('.arrow.prev').count()==0,'no back arrow on the first block')
    pg.click('.arrow.next'); b=T(); pg.click('.arrow.next'); c=T(); pg.wait_for_timeout(300); pg.screenshot(path='arrows.png'); pg.click('.arrow.prev'); ok(len({a,b,c})==3 and T()==b,'arrow buttons move between blocks')
    pg.keyboard.press('ArrowRight'); ok(T()==c,'arrow keys move between blocks')
    sw=lambda x,y:pg.evaluate("([x,y])=>{const s=document.querySelector('.stage img'),t=(n,X)=>s.dispatchEvent(new TouchEvent(n,{bubbles:true,cancelable:true,touches:n==='touchend'?[]:[new Touch({identifier:1,target:s,clientX:X,clientY:300})],changedTouches:[new Touch({identifier:1,target:s,clientX:X,clientY:300})]}));t('touchstart',x);t('touchend',y)}",[x,y])
    sw(100,300); ok(T()==b,'swipe moves between blocks'); sw(300,290); ok(T()==b,'a tap does not')
    for _ in range(18): pg.keyboard.press('ArrowRight')
    ok(pg.locator('.arrow.next').count()==0,'no next arrow on the last block')
    pg.set_viewport_size({'width':390,'height':800}); pg.keyboard.press('ArrowLeft'); pg.wait_for_timeout(300); pg.screenshot(path='arrows-phone.png'); pg.set_viewport_size({'width':1360,'height':860}); pg.keyboard.press('Escape')
    # bulk
    pg.click('.bar >> text=Select'); c=pg.locator('.cell[data-id]'); c.nth(0).click(); c.nth(6).click(modifiers=['Shift']); ok('7 selected' in pg.inner_text('#bulk'),'shift select')
    pg.click('#bulk >> text=Add to channel'); pg.click('.pick >> text=Interface shots'); pg.click('#dialog >> text=Done')
    pg.click('#bulk >> text=Tag'); pg.fill('#dialog input','ui'); pg.press('#dialog input','Enter'); pg.click('#dialog >> text=Done'); pg.click('.bar >> text=Stop selecting'); saved()
    ok(sum('ui' in b['tags'] for b in st()['lib']['blocks'].values())==7,'bulk tag')
    c=pg.locator('.cell[data-id]'); c.nth(9).drag_to(pg.locator('.chan >> text=Colour')); c.nth(10).drag_to(pg.locator('.chan >> text=Colour')); saved()
    ok(sum(len(b['channels'])>0 for b in st()['lib']['blocks'].values())>=3,'drag into channel')
    pg.evaluate('scrollTo(0,0)'); pg.wait_for_timeout(400); pg.screenshot(path='clean.png')
    pg.fill('#search','geometric'); pg.wait_for_function("document.querySelectorAll('.cell[data-id]').length===1"); ok(True,'search by tag'); pg.fill('#search',''); pg.wait_for_timeout(300)
    pg.fill('.adder textarea','https://www.youtube.com/shorts/abcdefghijk'); pg.click('.adder >> text=Add'); pg.fill('.adder textarea','Notes to self: keep the grid quiet and let the pictures talk.'); pg.click('.adder >> text=Add'); saved()
    ok(sorted(x['type'] for x in st()['lib']['blocks'].values())[-1]=='video','short saved as video')
    # xss
    pg.fill('.adder textarea','<img src=x onerror=alert(1)>'); pg.click('.adder >> text=Add'); saved(); ok(pg.locator('img[src=x]').count()==0,'pasted HTML stays text')
    U.urlopen(B+'/_stale')
    pg.click('.sq.words >> nth=0'); pg.click('text=Delete block'); pg.click('text=Click again to delete'); saved(); pg.keyboard.press('Escape'); ok(len(st()['lib']['blocks'])==22,'delete, and retries after a conflict')
    # extension
    sw=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker'); eid=sw.url.split('/')[2]
    op=ctx.new_page(); op.goto(f'chrome-extension://{eid}/options.html')
    r=op.evaluate("b=>chrome.runtime.sendMessage({type:'connect',cfg:{owner:'me',repo:'library',token:'good',api:b}})",B); ok(r.get('ok'),f'extension connects {r}')
    w=ctx.new_page(); w.goto(B+'/page/feed'); w.bring_to_front(); w.wait_for_timeout(700)
    w.mouse.move(200,200); w.mouse.move(210,210); w.wait_for_timeout(200); w.screenshot(path='ext1.png')
    w.mouse.move(45,105); w.mouse.click(45,105); t0=time.time()
    while len(st()['lib']['blocks'])<23 and time.time()-t0<10: w.wait_for_timeout(100)
    b=list(st()['lib']['blocks'].values())[-1]; ok(b['title']=='Overlay shot' and b['source'].endswith('/page/shots/99') and b['type']=='image',f"one-click save through an overlay {time.time()-t0:.1f}s")
    w.wait_for_timeout(700); w.screenshot(path='ext2.png')
    w.mouse.move(200,500); w.mouse.move(210,510); w.wait_for_timeout(200); bx=w.evaluate("(()=>{const r=document.querySelector('video').getBoundingClientRect();return [r.x+30,r.y+25]})()"); w.mouse.move(*bx); w.mouse.click(*bx); w.wait_for_timeout(2500)
    b=list(st()['lib']['blocks'].values())[-1]; ok(b['type']=='link' and b.get('thumb'),f"non-YouTube video saves still + link ({b.get('w')}x{b.get('h')})")
    pop=ctx.new_page(); pop.set_viewport_size({'width':280,'height':300}); pop.goto(f'chrome-extension://{eid}/popup.html'); pop.wait_for_timeout(800); pop.screenshot(path='popup.png'); ok(pop.locator('#channel option').count()==5,'popup lists channels')
    pg.bring_to_front(); pg.evaluate("dispatchEvent(new Event('focus'))"); pg.wait_for_selector('text=Overlay shot'); ok(True,'site picks up extension saves')
    pg.evaluate("document.activeElement.blur();scrollTo(0,0)"); pg.wait_for_timeout(500); pg.screenshot(path='home.png')
    pg.select_option('[aria-label=View]','table'); pg.wait_for_timeout(200); pg.screenshot(path='table.png'); pg.select_option('[aria-label=View]','grid')
    pg.set_viewport_size({'width':390,'height':800}); pg.wait_for_timeout(300); pg.screenshot(path='mobile.png'); print('overflow',pg.evaluate('document.documentElement.scrollWidth'))
    # scale
    pg.set_viewport_size({'width':1360,'height':860})
    print(pg.evaluate("""async()=>{const m=await import('./extension/shared/store.js');const l=m.emptyLibrary();for(let i=0;i<5000;i++)l.blocks['x'+i]={type:'image',title:'Block '+i,note:'',tags:['a'],channels:[],created:i,src:'media/'+i+'.webp',thumb:'media/thumbs/'+i+'.webp',w:1600,h:1200,bytes:200000,source:'https://example.com/shots/'+i};const t=performance.now();const s=m.serialise(l);const ok=Object.keys(m.normalise(JSON.parse(s)).blocks).length;return [s.length,ok,performance.now()-t]}"""))
    v=ctx.browser; print('errors',[e for e in errs if '401' not in e])
finally: srv.kill()
