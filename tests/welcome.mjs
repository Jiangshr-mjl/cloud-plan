// Run node tests/welcome.mjs with the local dev server running. No live account requests.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'msedge'});
try {
  const page=await browser.newPage({reducedMotion:'reduce'});
  page.setDefaultTimeout(7500);
  const key='welcome-local-ui-demo-0000000000';
  let calls=0, state='reject', release;
  const waiting=new Promise(resolve=>{release=resolve});
  await page.route('**/api/work-time',r=>r.fulfill({json:{days:[]}}));
  await page.route('**/api/planner',async r=>{
    calls++;
    if(state==='offline')return r.abort('failed');
    if(state==='reject')return r.fulfill({status:401,json:{error:'密钥无效，请重新输入'}});
    await waiting;
    return r.fulfill({json:{revision:1,tasks:[]}});
  });
  await page.goto('http://127.0.0.1:5173');
  const field=page.getByLabel('访问密钥',{exact:true});
  const button=page.getByRole('button',{name:'打开计划表',exact:true});
  await field.waitFor();
  assert.equal(await field.getAttribute('type'),'password');
  assert.equal(await page.getByRole('navigation').count(),0);
  assert.equal(await page.locator('.welcome h1').innerText(),'让计划灵活，\n让生活轻盈。');
  for(const [width,height] of [[1360,900],[1024,768],[820,930],[390,844],[360,720],[320,568]]){
    await page.setViewportSize({width,height});
    const bounds=await button.boundingBox();
    assert.ok(bounds.y+bounds.height<=height,String(width));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth && scrollY===0));
    console.log(width,'first screen fits');
  }
  await button.click();
  const alert=page.getByRole('alert');
  await alert.waitFor();
  await field.fill('sample');
  await field.press('Enter');
  assert.match(await alert.innerText(),/32/);
  assert.equal(calls,0);
  await page.getByRole('button',{name:'清空密钥'}).click();
  assert.equal(await field.inputValue(),'');
  await field.fill(key);
  await button.click();
  await page.getByText('密钥无效，请重新输入').waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem('daylight.access-key')),null);
  state='offline';
  await button.click();
  await page.getByText('暂时无法连接云端，请检查网络后重试。').waitFor();
  assert.equal(await field.inputValue(),key);
  state='ok';
  await field.press('Enter');
  assert.ok(await page.locator('.unlock-card button[type=submit]').isDisabled());
  release();
  await page.locator('.daily-layout').waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem('daylight.access-key')),key);
  state='offline';
  await page.reload();
  await field.waitFor();
  await field.fill('sample');
  await page.getByRole('button',{name:'清空密钥'}).click();
  await field.waitFor();
  state='ok';
  await page.getByRole('button',{name:'重新连接已记住的密钥'}).click();
  await page.locator('.daily-layout').waitFor();
  console.log('static welcome, invalid input, rejected key, offline retry, unlock and remembered-key reconnect passed');
} finally {await browser.close();}
