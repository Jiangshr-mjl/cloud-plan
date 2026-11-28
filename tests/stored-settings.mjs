import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const browser = await chromium.launch({channel:'msedge'});
try {
  const context = await browser.newContext();
  await context.route('**/api/planner', route => route.fulfill({json:{revision:0,tasks:[]}}));
  await context.route('**/api/work-time', route => route.fulfill({json:{days:[]}}));
  const page = await context.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    localStorage.setItem('daylight.access-key','stored-settings-test-key-0000000');
    localStorage.setItem('cloud-plan.work-paused','true');
    localStorage.setItem('cloud-plan.goal-view','timeline');
    localStorage.setItem('cloud-plan.habit-notifications','true');
  });
  await page.goto('http://127.0.0.1:5173');
  await page.getByRole('button',{name:'恢复计时',exact:true}).waitFor();
  await page.getByRole('button',{name:'项目管理',exact:true}).click();
  await page.locator('.project-timeline').waitFor();
  await page.getByRole('button',{name:'21天习惯养成',exact:true}).click();
  await page.getByRole('button',{name:'关闭本机通知',exact:true}).waitFor();
  await page.getByRole('button',{name:'关闭本机通知',exact:true}).click();
  assert.equal(await page.evaluate(()=>localStorage.getItem('cloud-plan.habit-notifications')),null);
  await page.getByRole('button',{name:'每日计划',exact:true}).click();
  await page.getByRole('button',{name:'恢复计时',exact:true}).click();
  assert.equal(await page.evaluate(()=>localStorage.getItem('cloud-plan.work-paused')),'false');
  const other = await context.newPage();
  await other.goto('http://127.0.0.1:5173');
  await other.evaluate(()=>localStorage.setItem('cloud-plan.work-paused','true'));
  await page.getByRole('button',{name:'恢复计时',exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS saved key, view, notifications, pause, cross-tab updates, no runtime errors');
} finally { await browser.close(); }
