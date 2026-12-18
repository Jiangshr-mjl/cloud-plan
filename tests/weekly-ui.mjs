import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright';
import {applyOperation,beijingDate,weekStart} from '../lib/planner.ts';
await mkdir('tests/output/weekly-ui',{recursive:true});
const browser=await chromium.launch({channel:'msedge'});
try{for(const width of [1360,390,320]){
 const page=await browser.newPage({viewport:{width,height:1000}}),now=new Date().toISOString();
 const root={id:randomUUID(),kind:'goal',parentId:null,title:'开发垂直速度反演V0算法',notes:'',plannedDate:null,weekDate:weekStart(beijingDate()),dueDate:'2026-12-20',important:true,urgent:false,order:0,completedAt:null,createdAt:now,updatedAt:now,version:0};
 const weekly={...root,id:randomUUID(),kind:'weekly',title:'本周阅读',weekDate:null,plannedDate:weekStart(beijingDate()),dueDate:null};
 const child={...root,id:randomUUID(),kind:'step',parentId:root.id,title:'阅读学习Radenz算法',weekDate:null};
 const parent={...root,id:randomUUID(),title:'强对流天气研究',weekDate:null};
 const top={...parent,id:randomUUID(),title:'我的作品'};
 const app={...parent,id:randomUUID(),parentId:top.id,title:'cloud-plan'};
 parent.parentId=app.id;
 root.parentId=parent.id;
 child.plannedDate=beijingDate();
 const direct={...child,id:randomUUID(),title:'顶层任务',parentId:top.id};
 let state={revision:0,tasks:[top,app,parent,root,weekly,child,direct]};
 await page.route('**/api/planner',async r=>{if(r.request().method()==='POST')state={revision:state.revision+1,tasks:applyOperation(state.tasks,r.request().postDataJSON().operation,state.revision+1)};await r.fulfill({json:state});});
 await page.addInitScript(()=>localStorage.setItem('daylight.access-key','weekly-ui-test-key-000000000000000'));
 await page.goto('http://127.0.0.1:5173');
 const parentLabel=page.locator('.week-focus .weekly-parent');
 await parentLabel.waitFor();
 assert.equal(await parentLabel.textContent(),[app.title,parent.title].join(' › '));
 const offsets=await page.locator('.task-list .task-row').evaluateAll(rows=>rows.map(row=>{
   const box=row.querySelector('.check-button').getBoundingClientRect();
   const title=row.querySelector('.task-title');
   const firstLine=title.getBoundingClientRect().top+parseFloat(getComputedStyle(title).lineHeight)/2;
   return Math.abs(box.top+box.height/2-firstLine);
 }));
 assert.ok(offsets.length && offsets.every(offset=>offset<=1),'checkbox centers on the first line of each daily task');
 const dailyPath=page.locator('.task-list .task-parent');
 assert.equal(await dailyPath.count(),1);
 assert.equal(await dailyPath.textContent(),[app.title,parent.title,root.title].join(' › '));
 if(width===1360){
   const title=await page.locator('.task-list .daily-task-heading .task-title').boundingBox();
   const path=await dailyPath.boundingBox();
   assert.ok(path.x>=title.x+title.width && Math.abs(path.y-title.y)<6,'project path follows the daily title on the same line');
 }
 for(const path of [parentLabel,dailyPath]){
   assert.ok(await path.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.scrollHeight<=el.clientHeight+1));
 }
 await page.locator('.task-list').first().screenshot({path:`tests/output/weekly-ui/${width}-daily.png`});
 await page.locator('.week-focus .project-card>summary').click();
 assert.ok(await parentLabel.isVisible());
 const input=page.getByRole('textbox',{name:`添加子任务：${root.title}`,exact:true});
 for(const title of ['复现计算流程','检查误差']){await input.fill(title);await input.press('Enter');await page.getByRole('button',{name:`编辑：${title}`,exact:true}).waitFor();assert.equal(await input.inputValue(),'');}
 const winput=page.getByRole('textbox',{name:'添加子任务：本周阅读',exact:true});
 assert.equal(await winput.count(),0);
 const toggle=page.getByRole('button',{name:'展开子任务：本周阅读',exact:true});
 await toggle.click();
 await winput.fill('保留未添加的草稿');
 await toggle.click();
 assert.equal(await winput.count(),0);
 await toggle.click();
 assert.equal(await winput.inputValue(),'保留未添加的草稿');
 await winput.fill('整理阅读笔记');await page.getByRole('button',{name:'确认添加子任务：本周阅读'}).click();
 await page.getByRole('button',{name:'编辑：整理阅读笔记',exact:true}).waitFor();
 assert.equal(await page.locator('.week-focus .task-meta').filter({hasText:root.title}).count(),0);
 await page.locator('.sync-status').click();
 await page.waitForFunction(()=>document.querySelector('.sync-status')?.textContent?.includes('已同步'));
 assert.equal(state.tasks.filter(t=>t.parentId===root.id).length,3);
 assert.equal(state.tasks.find(t=>t.title==='复现计算流程').dueDate,root.dueDate);
 assert.equal(state.tasks.find(t=>t.title==='整理阅读笔记').parentId,weekly.id);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 const settings=page.getByLabel(`项目设置：${root.title}`,{exact:true});
 await settings.click();
 const panel=page.locator('.week-focus .project-settings[open]');
 const panelBox=await panel.boundingBox();
 const formBox=await input.boundingBox();
 const taskBox=await page.locator('.week-focus').getByRole('button',{name:`编辑：${child.title}`,exact:true}).boundingBox();
 assert.ok(panelBox.y+panelBox.height<=formBox.y,'settings reserve their own space above quick entry');
 assert.ok(panelBox.y+panelBox.height<=taskBox.y,'settings do not overlap subtasks');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.locator('.week-focus').screenshot({path:`tests/output/weekly-ui/${width}-settings.png`});
 await settings.click();
 await page.locator('.week-focus').screenshot({path:`tests/output/weekly-ui/${width}.png`});
 console.log(width,'inline creation, repeat entry, deadline, parent labels and overflow passed');await page.close();
}}finally{await browser.close();}
