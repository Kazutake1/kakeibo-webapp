const {test,expect}=require('@playwright/test');

test.use({serviceWorkers:'block'});
const key='kakeibo-v1';
const tx={id:'sample-device-row',date:'2026-01-02',type:'income',category:'給与',item:'テスト用',amount:1250,amountExpression:'1250',memo:''};
const fixture={transactions:[tx],budgets:{},categories:{}};
function session(id){
  return {access_token:'fixture-token-'+id,refresh_token:'fixture-refresh-'+id,expires_at:Math.floor(Date.now()/1000)+3600,user:{id,email:id+'@example.test'}};
}
async function setup(page){
  const writes=[];
  await page.route('https://*.supabase.co/**',async route=>{
    const request=route.request(),url=new URL(request.url());
    const authenticated=(request.headers().authorization||'').replace('Bearer fixture-token-','');
    let status=200, body={};
    if(url.pathname==='/auth/v1/token')body=session(request.postDataJSON().email.split('@')[0]);
    else if(url.pathname==='/auth/v1/user')body=session(authenticated).user;
    else if(url.pathname==='/rest/v1/kakeibo_user_state'){
      if(request.method()==='GET')body=[];
      else{writes.push({authenticated,body:request.postDataJSON()});status=201;body=[{sync_version:1}]}
    }else if(url.pathname!=='/auth/v1/logout')throw Error('Unexpected request in fixture');
    await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  });
  await page.goto('/');
  await page.evaluate(()=>showPanel('settings'));
  return writes
}
async function login(page,id){
  await page.locator('#syncEmail').fill(id+'@example.test');
  await page.locator('#syncPassword').fill('fixture-password');
  await page.locator('#syncSignedOut button[type=submit]').click()
}
const saved=page=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);

test('unassigned meaningful data needs confirmation before the first upload; cancel preserves all local data',async({page})=>{
  await page.addInitScript(({key,fixture})=>localStorage.setItem(key,JSON.stringify(fixture)),{key,fixture});
  const writes=await setup(page);
  let prompt;
  const onDialog=async dialog=>{prompt=dialog.message();await dialog.dismiss()};
  page.once('dialog',onDialog);
  await login(page,'owner-a');
  await expect(page.locator('#syncStatusTitle')).toHaveText('同期を中止しました');
  expect(prompt).toContain('owner-a@example.test');
  expect(writes).toEqual([]);
  expect(await saved(page)).toEqual(fixture);

  page.once('dialog',dialog=>dialog.accept());
  await page.locator('#syncNowBtn').click();
  await expect(page.locator('#syncStatusTitle')).toHaveText('同期済み');
  expect(writes).toHaveLength(1);
  expect(writes[0].authenticated).toBe('owner-a');
  expect(writes[0].body.state.transactions).toEqual([tx]);
  expect(writes[0].body.state).not.toHaveProperty('_syncOwner');
  expect(await saved(page)).toMatchObject({_syncOwner:'owner-a',transactions:[tx]});
});

test('an owned ledger is kept through sign-out and only the original account can use it',async({page})=>{
  await page.addInitScript(({key,fixture})=>localStorage.setItem(key,JSON.stringify({...fixture,_syncOwner:'owner-a'})),{key,fixture});
  const writes=await setup(page);
  await login(page,'owner-a');
  await expect(page.locator('#syncStatusTitle')).toHaveText('同期済み');
  await page.locator('#syncSignOutBtn').click();
  await expect(page.locator('#syncSignedOut')).toBeVisible();
  const before=await saved(page);
  await login(page,'owner-b');
  await expect(page.locator('#syncStatusTitle')).toHaveText('同期を保留しました');
  await expect(page.locator('#syncStatusDetail')).toContainText('別のブラウザ');
  await expect(page.locator('#syncSignedOut')).toBeVisible();
  expect(writes.map(w=>w.authenticated)).toEqual(['owner-a']);
  expect(await saved(page)).toEqual(before);
});
