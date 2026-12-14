// Run with node --import tsx tests/settings-backup.mjs. All account data stays in memory.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {tasks} from '../scripts/ui-preview-fixtures.mjs';
import {applyOperation,makeBackup} from '../lib/planner.ts';

const browser=await chromium.launch({channel:'msedge'});
try {
  const page=await browser.newPage({reducedMotion:'reduce'});
  page.setDefaultTimeout(7000);
  let state={revision:1,tasks:structuredClone(tasks)};
  await page.route('**/api/work-time',r=>r.fulfill({json:{days:[]}}));
  await page.route('**/api/planner',r=>{
    if(r.request().method()==='POST'){
      const {revision,operation}=r.request().postDataJSON();
      assert.equal(revision,state.revision);
      state={revision:revision+1,tasks:applyOperation(state.tasks,operation,revision+1)};
    }
    return r.fulfill({json:state});
  });
  const key='local-settings-page-fixture-000000000';
  await page.addInitScript(value=>localStorage.setItem('daylight.access-key',value),key);
  await page.goto('http://127.0.0.1:5173');
  const nav=page.getByRole('navigation');
  const button=name=>page.getByRole('button',{name,exact:true});
  const settings=()=>nav.getByRole('button',{name:'设置与备份',exact:true}).click();
  await settings();
  const panel=page.locator('.settings-grid');
  const sync=panel.getByRole('button',{name:'立即同步',exact:true});
  await sync.click();
  await page.getByText('已同步最新计划。').waitFor();
  assert.ok(!(await page.locator('body').innerText()).includes(key));
  assert.equal(await panel.locator('a').getAttribute('href'),'/oauth/manage');
  const download=async name=>{
    const [result]=await Promise.all([page.waitForEvent('download'),button(name).click()]);
    let data='';
    for await(const chunk of await result.createReadStream()) data+=chunk;
    assert.ok(!data.includes(key));
    return JSON.parse(data);
  };
  const exported=await download('导出备份');
  assert.deepEqual(exported.tasks,tasks);
  const upload=async data=>panel.locator('input[type=file]').setInputFiles({
    name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))
  });
  await upload({tasks:[]});
  await panel.getByRole('alert').waitFor();
  assert.equal(await panel.locator('.import-preview').count(),0);
  const replacement=makeBackup(tasks.filter(t=>t.kind==='daily'));
  await upload(replacement);
  await panel.locator('.import-preview').waitFor();
  for(const width of [1360,1024,820,768,390,320]){
    await page.setViewportSize({width,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.ok(await panel.locator('button,a').evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth+1)),String(width));
    console.log(width,'settings and restore preview fit');
  }
  await button('取消').click();
  await upload(replacement);
  const restore='备份当前数据并替换';
  page.once('dialog',d=>d.dismiss());
  await button(restore).click();
  assert.equal(state.revision,1);
  assert.ok(await button(restore).isVisible());
  page.once('dialog',d=>d.accept());
  const before=await download(restore);
  assert.deepEqual(before.tasks,tasks);
  await panel.getByText('1 项待同步').waitFor();
  assert.ok(await button('忘记本机密钥').isDisabled());
  await sync.click();
  await panel.getByText('已连接云端').waitFor();
  assert.deepEqual(state.tasks.map(t=>t.id),replacement.tasks.map(t=>t.id));
  page.once('dialog',d=>d.dismiss());
  await button('忘记本机密钥').click();
  assert.ok(await panel.isVisible());
  await button('前往工作记录单独导出时长').click();
  await button('导出时长').waitFor();
  console.log('export, validation, cancellation, pre-restore backup, sync, key cancellation and work-time shortcut passed');
} finally { await browser.close(); }
