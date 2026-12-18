// Run with node --import tsx tests/habit-grid.mjs against the local dev server.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { applyOperation, promoteUrgency } from '../lib/planner.ts';
import { tasks, day } from '../scripts/ui-preview-fixtures.mjs';

const browser = await chromium.launch({channel:'msedge'});
try {
  const page = await browser.newPage({reducedMotion:'reduce'});
  page.setDefaultTimeout(6500);
  page.on('dialog', dialog => dialog.accept());
  let state = {revision:1,tasks:structuredClone(tasks)};
  await page.route('**/api/work-time', r=>r.fulfill({json:{days:[]}}));
  await page.route('**/api/planner', async r=>{
    if (r.request().method()==='POST') {
      const {operation} = r.request().postDataJSON();
      const revision = state.revision + 1;
      state = {revision,tasks:promoteUrgency(applyOperation(state.tasks,operation,revision),revision)};
    }
    await r.fulfill({json:state});
  });
  await page.addInitScript(()=>localStorage.setItem('daylight.access-key','habit-test-fixture-0000000000000000'));
  await page.goto('http://127.0.0.1:5173');
  const button = name => page.getByRole('button',{name,exact:true});
  await page.locator('nav').getByRole('button',{name:'打卡',exact:true}).click();
  const card = page.locator('.habit-card').last();
  await card.waitFor();
  for (const width of [1360,820,390,360,320]) {
    await page.setViewportSize({width,height:844});
    const layout=await page.locator('.habit-card').evaluateAll(cards=>cards.map(card=>{
      const cells=[...card.querySelectorAll('.habit-days button')];
      return [cells.length,new Set(cells.map(c=>c.offsetTop)).size,new Set(cells.map(c=>c.offsetLeft)).size,
        cells.some(c=>c.scrollWidth>c.clientWidth+1),document.documentElement.scrollWidth>innerWidth];
    }));
    for(const values of layout) assert.deepEqual(values,[21,3,7,false,false],String(width));
    console.log(width,'21 cells fit');
  }
  await button('收起提醒说明').click();
  await button('提醒设置').click();
  assert.ok(await button('开启浏览器通知').isVisible());
  assert.equal(await card.locator('.habit-days button:disabled').count(),16);
  await button('今日打卡').click();
  await page.getByText('本期已打卡 2 / 2 项',{exact:true}).waitFor();
  await card.locator('.missed').click();
  assert.equal(await card.locator('.done').count(),5);
  await card.locator('.today').click();
  assert.equal(await card.locator('.done').count(),4);
  await card.getByRole('button',{name:'编辑',exact:true}).click();
  assert.equal(await page.getByLabel('打卡次数').inputValue(),'21');
  await page.getByLabel('行动说明').fill('晚饭后散步');
  await button('保存打卡').click();
  await page.getByTitle('立即同步',{exact:true}).click();
  await page.getByText('已同步',{exact:true}).waitFor();
  const saved=state.tasks.find(t=>t.notes==='晚饭后散步');
  assert.ok(saved.habit.checks.includes(day(-2)) && !saved.habit.checks.includes(day(0)));
  await page.reload();
  await page.locator('nav').getByRole('button',{name:'打卡',exact:true}).click();
  await page.getByText('晚饭后散步').waitFor();
  assert.equal(await card.locator('.done').count(),4);
  await button('新建打卡').click();
  await page.getByLabel('打卡名称').fill('每周游泳');
  assert.equal(await page.locator('.habit-editor input[type=date]').count(),0);
  assert.equal(await page.getByLabel('打卡次数').inputValue(),'');
  await page.getByLabel('打卡次数').fill('30');
  await page.getByLabel('打卡周期').selectOption('week');
  await button('保存打卡').click();
  await button('本周打卡').click();
  await button('本周已打卡').waitFor();
  await button('下一页').click();
  assert.equal(await card.locator('.habit-days button').count(),9);
  await button('上一页').click();
  assert.equal(await card.locator('.today.done').count(),1);
  await card.getByRole('button',{name:'编辑',exact:true}).click();
  await page.getByLabel('打卡次数').fill('');
  await page.getByLabel('打卡周期').selectOption('month');
  await page.getByLabel('打卡名称').fill('每月游泳');
  await button('保存打卡').click();
  await button('本月已打卡').waitFor();
  assert.equal(await card.locator('.done').count(),1);
  await card.getByText(/不限次数/).waitFor();
  await card.locator('.today').click();
  await button('本月打卡').waitFor();
  await button('新建打卡').click();
  await page.getByLabel('打卡名称').fill('随时散步');
  await button('保存打卡').click();
  await card.getByText(/不限次数/).waitFor();
  await page.getByTitle('立即同步',{exact:true}).click();
  await page.getByText('已同步',{exact:true}).waitFor();
  assert.equal(state.tasks.at(-1).habit.target,null);
  assert.equal(state.tasks.at(-1).plannedDate,day(0));
  console.log('check, make up, undo, edit, sync and reload passed');
} finally { await browser.close(); }
