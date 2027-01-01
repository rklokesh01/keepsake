import os,subprocess,time,tempfile,json
from playwright.sync_api import sync_playwright
B='http://127.0.0.1:8123';srv=subprocess.Popen(['node','mock.mjs']);time.sleep(1)
def ok(c,m):print('PASS' if c else 'FAIL',m)
try:
  with sync_playwright() as p:
    E=os.environ['REPO']+'/extension'
    b=p.chromium.launch(channel='chromium',args=['--no-proxy-server'])
    def prof():
        c=b.new_context();c.set_default_timeout(15000);c.route('https://api.github.com/**',lambda r:r.fulfill(response=r.fetch(url=r.request.url.replace('https://api.github.com',B).replace('rklokesh01/keepsake','me/library'))));pg=c.new_page();pg.goto(B+'/me/library/');return pg
    a=prof();a.click('main .btn.main');a.fill('#dialog input >> nth=0','me/library');a.fill('#dialog input >> nth=1','good');a.click('#dialog .btn.main');a.wait_for_selector('.adder');ok(True,'token sign-in still works')
    a.fill('.adder textarea','hello');a.click('.adder >> text=Add');a.wait_for_timeout(2000)
    a.click('text=Settings');a.screenshot(path='set.png');a.click('text=Set a password for all browsers')
    P='river lantern cobalt moth';i=a.locator('#dialog input[type=password]');i.nth(0).fill(P);i.nth(1).fill('x'*20);a.click('text=Save password');a.wait_for_selector('text=don’t match');i.nth(1).fill(P);a.screenshot(path='pw.png');a.click('text=Save password');a.wait_for_selector('text=Password saved');ok(True,'password set')
    import urllib.request as U
    k=U.urlopen(B+'/me/library/data/key.json').read().decode();ok('good' not in k and P not in k,'stored file shows neither token nor password')
    c=prof();c.wait_for_selector('.cell');ok(c.locator('.adder').count()==0,'second browser starts view-only')
    c.click('#top >> text=Sign in');c.fill('#dialog input[type=password]','wrong password here');c.click('#dialog .btn.main');c.wait_for_selector('text=isn’t right');ok(True,'wrong password refused')
    c.screenshot(path='signin.png');c.fill('#dialog input[type=password]',P);c.click('#dialog .btn.main');c.wait_for_selector('.adder');c.click('.sq.words');ok(c.locator('text=Delete block').count()==1,'second browser can edit and delete');c.reload();c.wait_for_selector('.adder');ok(True,'stays signed in')
    x=p.chromium.launch_persistent_context(tempfile.mkdtemp(),headless=True,channel='chromium',args=[f'--disable-extensions-except={E}',f'--load-extension={E}','--no-proxy-server']);sw=x.service_workers[0] if x.service_workers else x.wait_for_event('serviceworker');o=x.new_page();u=f"chrome-extension://{sw.url.split('/')[2]}/options.html";o.goto(u)
    o.evaluate("b=>chrome.storage.local.set({cfg:{owner:'me',repo:'library',api:b,token:'none'}})",B);o.reload();o.fill('#password',P);o.click('#go');o.locator('#msg',has_text='Point at any image').wait_for(timeout=15000);o.screenshot(path='opt.png');ok(True,'extension signs in with the password')
finally: srv.kill()
