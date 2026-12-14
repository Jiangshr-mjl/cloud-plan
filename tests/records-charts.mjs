// Run with node tests/records-charts.mjs against the local dev server.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {tasks,day} from '../scripts/ui-preview-fixtures.mjs';

const browser=await chromium.launch({channel:'msedge'});
try {
  const page=await browser.newPage({reducedMotion:'reduce'});
  page.setDefaultTimeout(6500);
  await page.route('**/api/planner',r=>r.fulfill({json:{revision:1,tasks}}));
  const days=[{day:day(0),seconds:3600},{day:day(-1),seconds:7200}];
  await page.route('**/api/work-time',r=>r.fulfill({json:{days}}));
  await page.addInitScript(()=>localStorage.setItem('daylight.access-key','history-chart-fixture-000000000000'));
  await page.goto('http://127.0.0.1:5173');
  const button=name=>page.getByRole('button',{name,exact:true});
  await button('工作记录').click();
  const charts=page.locator('.records-charts .completion-chart');
  const time=charts.first(), done=charts.last();
  await time.getByText('26',{exact:true}).waitFor();
  for(const width of [1360,1024,900,820,390,320]){
    await page.setViewportSize({width,height:900});
    const boxes=await charts.evaluateAll(nodes=>nodes.map(node=>{
      const area=node.querySelector('.chart-scroll');
      return [node.querySelector('.chart-track').getBoundingClientRect().bottom,
        area.scrollWidth-area.clientWidth,document.documentElement.scrollWidth-innerWidth];
    }));
    for(const [,scroll,overflow] of boxes) assert.ok(scroll<=1 && overflow<=0,JSON.stringify({width,boxes}));
    if(width>850) assert.ok(Math.abs(boxes[0][0]-boxes[1][0])<1,JSON.stringify({width,boxes}));
    console.log(width,'chart geometry passed');
  }
  const heights=await time.locator('.chart-bar').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().height));
  assert.equal(heights[0],0);
  assert.ok(Math.abs(heights[5]-2*heights[6])<1);
  const titles=page.locator('.history-card .task-title:visible');
  await time.locator('.chart-column').nth(5).click();
  assert.equal(await titles.count(),2);
  assert.equal(await done.locator('.chart-column').nth(5).getAttribute('aria-pressed'),'true');
  await page.getByLabel('统计任务类型').selectOption('step');
  assert.equal(await titles.count(),1);
  await button('清除筛选').click();
  await page.getByLabel('统计时间范围').selectOption('12');
  assert.equal(await done.locator('.chart-column').count(),12);
  await done.locator('.chart-column').last().click();
  assert.ok(await titles.count()>0);
  await button('清除筛选').click();
  for(const label of ['工作时长统计范围','统计时间范围'])await page.getByLabel(label).selectOption('30');
  assert.equal(await page.locator('.chart-column').count(),60);
  assert.ok(await page.locator('.chart-scroll').evaluateAll(areas=>areas.every(a=>a.scrollLeft+a.clientWidth>=a.scrollWidth-1)));
  await page.locator('.work-days summary').click();
  assert.equal(await page.locator('.work-days>div').count(),2);
  const [download]=await Promise.all([page.waitForEvent('download'),button('导出时长').click()]);
  const stream=await download.createReadStream();
  let raw='';
  for await(const chunk of stream)raw+=chunk;
  assert.deepEqual(JSON.parse(raw).days,days);
  console.log('scale, date filters, monthly selection, type, details and export passed');
} finally {await browser.close();}
