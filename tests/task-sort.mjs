import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import { applyOperation, beijingDate, weekStart } from '../lib/planner.ts';

const browser = await chromium.launch({channel:'msedge'});
try {
  for (const width of [1360,390]) {
    const page = await browser.newPage({viewport:{width,height:1000}});
    const now = new Date().toISOString();
    const base = {notes:'保留备注',dueDate:null,important:true,urgent:false,completedAt:null,createdAt:now,updatedAt:now,version:0};
    const parent = {...base,id:randomUUID(),kind:'goal',parentId:null,title:'排序测试项目',plannedDate:null,order:0};
    const tasks = ['第一项','第二项','第三项'].map((title,order)=>({...base,id:randomUUID(),kind:'step',parentId:parent.id,title,plannedDate:beijingDate(),order}));
    const weekly={...parent,id:randomUUID(),kind:'weekly',title:'独立周重点',plannedDate:weekStart(beijingDate())};
    const steps=tasks.map(t=>({...t,id:randomUUID(),parentId:weekly.id,plannedDate:null}));
    parent.weekDate=weekStart(beijingDate());
    let state = {revision:0,tasks:[parent,...tasks,weekly,...steps]};
    const operations=[];
    await page.route('**/api/planner',async route=>{
      if(route.request().method()==='POST'){
        const {operation}=route.request().postDataJSON();operations.push(operation);
        state={revision:state.revision+1,tasks:applyOperation(state.tasks,operation,state.revision+1)};
      }
      await route.fulfill({json:state});
    });
    await page.addInitScript(()=>localStorage.setItem('daylight.access-key','sort-test-key-00000000000000000'));
    await page.goto('http://127.0.0.1:5173');
    const list=page.locator('.task-list .sortable-tasks');
    const order=()=>list.locator(':scope > .sortable-task .task-title').allTextContents();
    await list.waitFor();
    assert.deepEqual(await order(),['第一项','第二项','第三项']);
    assert.equal(await list.locator('.task-sort-handle').count(),0);
    const first=list.getByRole('button',{name:'编辑：第一项',exact:true});
    async function drag(cancel=false) {
      await first.scrollIntoViewIfNeeded();
      const a=await first.boundingBox(),b=await list.getByRole('button',{name:'编辑：第三项',exact:true}).boundingBox();
      await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();
      await page.mouse.move(b.x+b.width/2,b.y+b.height,{steps:15});
      await page.locator('.sort-lifted').waitFor();
      if(cancel)await page.keyboard.press('Escape');
      await page.mouse.up();
      await page.locator('.sort-lifted').waitFor({state:'hidden'});
    }
    await drag(true);
    assert.deepEqual(await order(),['第一项','第二项','第三项']);
    assert.equal(operations.length,0);
    await drag();
    assert.deepEqual(await order(),['第二项','第三项','第一项']);
    assert.equal(await page.locator('.task-dialog[open]').count(),0);
    await first.click();
    await page.locator('.task-dialog[open]').waitFor();
    await page.keyboard.press('Escape');
    await first.focus();await page.keyboard.press('ArrowUp');
    assert.deepEqual(await order(),['第二项','第一项','第三项']);
    await page.getByTitle('立即同步',{exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('.sync-status')?.textContent?.includes('已同步'));
    for(const task of tasks){const stored=state.tasks.find(t=>t.id===task.id);assert.equal(stored.parentId,parent.id);assert.equal(stored.plannedDate,task.plannedDate);assert.equal(stored.notes,task.notes);}
    assert.deepEqual([...state.tasks.filter(t=>t.parentId===parent.id)].sort((a,b)=>a.order-b.order).map(t=>t.title),['第二项','第一项','第三项']);
    await page.reload();await list.waitFor();assert.deepEqual(await order(),['第二项','第一项','第三项']);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.screenshot({path:`outputs/task-sort-${width}.png`,fullPage:true});
    async function moveFirstBelowSecond(group) {
      await group.scrollIntoViewIfNeeded();
      assert.equal(await group.locator('.task-sort-handle').count(),0);
      const titles=group.locator('.task-title');
      const [one,two,three]=await titles.allTextContents();
      const a=await titles.nth(0).boundingBox(),b=await titles.nth(1).boundingBox();
      await page.mouse.move(a.x+5,a.y+5);
      await page.mouse.down();
      await page.mouse.move(b.x+5,b.y+b.height+1,{steps:12});
      await group.locator('.sort-lifted').waitFor({timeout:3000});
      await page.mouse.up();
      await group.locator('.sort-lifted').waitFor({state:'hidden'});
      assert.deepEqual(await titles.allTextContents(),[two,one,three]);
      assert.equal(await page.locator('dialog[open]').count(),0);
    }
    await page.getByRole('button',{name:'展开子任务：独立周重点'}).click();
    await moveFirstBelowSecond(page.locator('.weekly-subtasks .sortable-tasks'));
    await page.locator('.week-focus .project-card>summary').first().click();
    const weeklyProject=page.locator('.week-focus .project-content>.sortable-tasks');
    await moveFirstBelowSecond(weeklyProject);
    await weeklyProject.getByRole('button',{name:'编辑：第二项',exact:true}).focus();
    await page.keyboard.press('ArrowUp');
    await page.getByRole('button',{name:'项目管理',exact:true}).click();
    await page.locator('.project-card').first().locator('summary').first().click();
    const projectList=page.locator('.project-content > .sortable-tasks').first();
    await projectList.getByRole('button',{name:'编辑：第一项',exact:true}).waitFor();
    await projectList.getByRole('button',{name:'编辑：第一项',exact:true}).focus();
    await page.keyboard.press('ArrowUp');
    assert.deepEqual(await projectList.locator(':scope > .sortable-task .task-title').allTextContents(),['第一项','第二项','第三项']);
    await moveFirstBelowSecond(projectList);
    assert.deepEqual(await projectList.locator(':scope > .sortable-task .task-title').allTextContents(),['第二项','第一项','第三项']);
    await page.screenshot({path:`outputs/task-sort-project-${width}.png`,fullPage:true});
    await page.close();console.log(`PASS ${width}px: drag, cancel, keyboard, save, reload, task associations`);
  }
} finally {await browser.close();}
