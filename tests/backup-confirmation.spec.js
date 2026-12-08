const {test,expect}=require('@playwright/test');
const fs=require('node:fs/promises');

test.use({serviceWorkers:'block',viewport:{width:390,height:740}});
const row=(id,date)=>({id,date,type:'variable',category:'その他',item:id,amount:100,amountExpression:'100',memo:''});
const old={transactions:[row('old','2026-11-30')],budgets:{'2026-11':{variable:{その他:100}}},categories:{variable:['その他']}};
const present={transactions:[...old.transactions,row('new','2026-12-08')],budgets:{...old.budgets,'2026-12':{variable:{その他:1500}}},categories:{variable:['その他','新カテゴリ']}};
const payload={name:'kakeibo-backup-2026-11.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(old))};
test.beforeEach(async({page})=>{
  await page.route('https://*.supabase.co/**',route=>route.abort());
  await page.addInitScript(data=>localStorage.setItem('kakeibo-v1',JSON.stringify(data)),present);
  await page.goto('/');
  await page.evaluate(()=>showPanel('settings'));
});

test('filename, both summaries and warning precede restore, export and cancel preserve current data',async({page})=>{
  await page.evaluate(()=>{
    syncUser={id:'mock'};
    window.restoreSyncCalls=0;
    scheduleCloudSync=()=>window.restoreSyncCalls++;
  });
  const input=page.locator('#importInput');
  const dialog=page.getByRole('dialog',{name:'復元内容を確認'});
  await input.setInputFiles(payload);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button',{name:'キャンセル'})).toBeFocused();
  await expect(dialog).toContainText(payload.name);
  await expect(dialog).toContainText('2件 ／ 最新：2026-12-08');
  await expect(dialog).toContainText('1件 ／ 最新：2026-11-30');
  await expect(dialog).toContainText('クラウドにも同期される');
  const downloading=page.waitForEvent('download');
  await dialog.getByRole('button',{name:'今の家計簿を書き出す'}).click();
  const saved=await downloading;
  expect(JSON.parse(await fs.readFile(await saved.path(),'utf8')).transactions).toEqual(present.transactions);
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button',{name:'キャンセル'}).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(()=>({storage:JSON.parse(localStorage.getItem('kakeibo-v1')),calls:window.restoreSyncCalls}))).toEqual({storage:present,calls:0});
  await input.setInputFiles(payload);
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button',{name:'キャンセル'}).press('Escape');
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(()=>state.transactions)).toEqual(present.transactions);
});

test('explicit confirmation alone saves normalized backup and schedules the existing sync once',async({page})=>{
  await page.evaluate(()=>{
    syncUser={id:'mock'};
    window.restoreUploads=[];
    scheduleCloudSync=()=>window.restoreUploads.push(deepCopy(state));
  });
  page.on('dialog',dialog=>dialog.accept());
  await page.locator('#importInput').setInputFiles(payload);
  await expect(page.locator('#backupRestoreDialog')).toBeVisible();
  expect(await page.evaluate(()=>({data:state.transactions,uploads:window.restoreUploads}))).toEqual({data:present.transactions,uploads:[]});
  await page.getByRole('button',{name:'置き換えて復元'}).click();
  await expect(page.locator('#backupRestoreDialog')).toBeHidden();
  const restored=await page.evaluate(()=>({saved:JSON.parse(localStorage.getItem('kakeibo-v1')),uploads:window.restoreUploads}));
  expect(restored.saved.transactions).toEqual(old.transactions);
  expect(restored.saved.budgets['2026-12']).toBeUndefined();
  expect(restored.saved.categories.variable).toEqual(old.categories.variable);
  expect(restored.uploads).toEqual([restored.saved]);
});

test('a change in another tab prevents overwrite and does not sync',async({page})=>{
  await page.evaluate(()=>{
    window.restoreSyncCalls=0;
    scheduleCloudSync=()=>window.restoreSyncCalls++;
  });
  await page.locator('#importInput').setInputFiles(payload);
  await expect(page.locator('#backupRestoreDialog')).toBeVisible();
  const changed={...present,transactions:[...present.transactions,row('other-tab','2026-12-09')]};
  await page.evaluate(value=>localStorage.setItem('kakeibo-v1',JSON.stringify(value)),changed);
  const messages=[];
  page.on('dialog',async dialog=>{messages.push(dialog.message());await dialog.accept()});
  await page.getByRole('button',{name:'置き換えて復元'}).click();
  expect(messages).toEqual([expect.stringContaining('別のタブ')]);
  expect(await page.evaluate(()=>({saved:JSON.parse(localStorage.getItem('kakeibo-v1')),transactions:state.transactions,calls:window.restoreSyncCalls}))).toEqual({saved:changed,transactions:present.transactions,calls:0});
});
