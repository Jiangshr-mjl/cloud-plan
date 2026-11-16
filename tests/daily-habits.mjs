import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {applyOperation,beijingDate,habitDate} from '../lib/planner.ts';
const b=await chromium.launch({channel:'msedge'});
try{for(const width of [1360,390,320]){
 const p=await b.newPage({viewport:{width,height:1000}}),today=beijingDate(),now=new Date().toISOString();
 const habit={id:randomUUID(),kind:'habit',parentId:null,title:'每天阅读二十分钟',notes:'',plannedDate:habitDate(today,-2),dueDate:null,important:false,urgent:false,order:0,completedAt:null,createdAt:now,updatedAt:now,version:0,habit:{checks:[habitDate(today,-1)],reminder:null}};
 let state={revision:0,tasks:[habit,{...habit,id:randomUUID(),title:'尚未开始',plannedDate:habitDate(today,2),habit:{checks:[],reminder:null}}]};
 await p.route('**/api/planner',async r=>{if(r.request().method()==='POST')state={revision:state.revision+1,tasks:applyOperation(state.tasks,r.request().postDataJSON().operation,state.revision+1)};await r.fulfill({json:state});});
 await p.addInitScript(()=>localStorage.setItem('daylight.access-key','daily-habit-test-key-00000000000000'));
 await p.goto('http://127.0.0.1:5173');
 await p.locator('.daily-habit').first().waitFor(); assert.equal(await p.locator('.daily-habit').count(),1);
 await p.getByRole('button',{name:`${habit.title} ${today} 打卡`,exact:true}).click();
 assert.equal(await p.locator('.daily-habit-check').getAttribute('aria-pressed'),'true');
 await p.locator('.sync-status').click();await p.waitForFunction(()=>document.querySelector('.sync-status')?.textContent?.includes('已同步'));
 assert.ok(state.tasks[0].habit.checks.includes(today));
 await p.getByRole('navigation').getByRole('button',{name:'21天习惯养成'}).click();
 assert.equal(await p.getByRole('button',{name:`${habit.title} ${today} 撤销打卡`,exact:true}).getAttribute('aria-pressed'),'true');
 await p.getByRole('navigation').getByRole('button',{name:'每日计划',exact:true}).click();
 await p.getByLabel('计划日期',{exact:true}).fill(habitDate(today,1));
 assert.equal(await p.locator('.daily-habit-check').isDisabled(),true);
 await p.getByLabel('计划日期',{exact:true}).fill(today);
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await p.locator('.daily-habits').screenshot({path:`tests/output/daily-habits-${width}.png`});
 console.log(width,'active filtering, shared check-in, future guard and layout passed');await p.close();
}}finally{await b.close();}
