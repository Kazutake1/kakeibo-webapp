const {test,expect}=require('@playwright/test');
const fs=require('node:fs/promises');

test.use({serviceWorkers:'block',timezoneId:'Asia/Tokyo'});

test('backup uses the local export date and time, not the viewed month',async({page})=>{
  await page.route('https://*.supabase.co/**',route=>route.abort());
  const fixture={transactions:[{id:'sample',date:'2025-05-06',type:'variable',category:'外食',item:'テスト',amount:123,amountExpression:'123',memo:''}],budgets:{},categories:{}};
  await page.addInitScript(fixture=>localStorage.setItem('kakeibo-v1',JSON.stringify(fixture)),fixture);
  await page.clock.setFixedTime(new Date('2026-03-01T15:04:00Z'));
  await page.goto('/');
  const snapshot=await page.evaluate(()=>{
    current=new Date(2025,4,1);
    showPanel('settings');
    return deepCopy(state);
  });
  const first=page.waitForEvent('download');
  await page.getByRole('button',{name:'JSONを書き出す'}).click();
  const download=await first;
  expect(download.suggestedFilename()).toBe('家計簿_26-03-02_0004.json');
  expect(JSON.parse(await fs.readFile(await download.path(),'utf8'))).toEqual(snapshot);

  await page.clock.setFixedTime(new Date('2026-03-02T05:30:00Z'));
  const second=page.waitForEvent('download');
  await page.getByRole('button',{name:'JSONを書き出す'}).click();
  expect((await second).suggestedFilename()).toBe('家計簿_26-03-02_1430.json');
});
