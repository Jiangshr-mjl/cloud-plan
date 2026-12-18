import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {applyOperation,requestSchema} from '../lib/planner.ts';

const browser=await chromium.launch({channel:'msedge'});
try {
  for(const width of [1360,390]){
    const touch=width===390;
    const page=await browser.newPage({viewport:{width,height:1000},hasTouch:touch,isMobile:touch});
    page.setDefaultTimeout(5500);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const make=(title,order,parentId=null)=>({id:randomUUID(),title,kind:'goal',parentId,plannedDate:null,dueDate:null,notes:'',important:true,urgent:false,order,completedAt:null,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),version:0});
    const a=make('界面优化',0),b=make('cloud-plan',1),c=make('整理素材',2),child=make('任务列表',0,a.id);
    let state={revision:0,tasks:[a,b,c,child]};
    await page.route('**/api/work-time',r=>r.fulfill({json:{days:[]}}));
    await page.route('**/api/planner',async r=>{
      if(r.request().method()==='POST'){
        const v=requestSchema.parse(r.request().postDataJSON());
        assert.equal(state.revision,v.revision);
        state={revision:state.revision+1,tasks:applyOperation(state.tasks,v.operation,state.revision+1)};
      }
      await r.fulfill({json:state});
    });
    await page.addInitScript(()=>localStorage.setItem('daylight.access-key','test-project-move-key-00000000000000'));
    await page.goto('http://127.0.0.1:5173');
    await page.getByRole('navigation').getByRole('button',{name:'项目管理'}).click();
    const card=t=>page.locator('[data-project-id="'+t.id+'"]');
    const heading=t=>card(t).locator(':scope > summary');
    const name=t=>heading(t).locator(':scope > strong');
    const order=()=>page.locator('.projects-list > .project-card').evaluateAll(rows=>rows.map(row=>row.dataset.projectId));
    const cdp=await page.context().newCDPSession(page);
    const finger=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});
    async function drag(from,to,where,cancel=false){
      await page.waitForTimeout(300);
      await name(from).scrollIntoViewIfNeeded();
      const start=await name(from).boundingBox(),end=await heading(to).boundingBox();
      const x=start.x+12,y=start.y+start.height/2;
      const tx=end.x+64,ty=end.y+(where==='before'?4:where==='after'?end.height-4:end.height/2);
      if (touch) {
        await finger('touchStart',x,y);
        await page.waitForTimeout(350);
        for(let i=1;i<=8;i++) await finger('touchMove',x+(tx-x)*i/8,y+(ty-y)*i/8);
      } else {
        await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(tx,ty,{steps:12});
      }
      await page.locator('.project-move-preview[data-mode="'+where+'"]').waitFor();
      if(!cancel) await page.screenshot({path:'outputs/project-'+where+'-'+width+'.png'});
      if(cancel)await page.keyboard.press('Escape');
      if(touch)await finger('touchEnd');else await page.mouse.up();
      await page.locator('.project-move-preview').waitFor({state:'detached'});
    }
    await name(a).waitFor();
    assert.equal(await page.locator('.project-drag-handle').count(),0);
    await name(a).click();
    assert.ok(await name(child).isVisible());
    await drag(a,child,'cancel',true);
    await name(a).click();
    await drag(c,a,'before',true);
    assert.deepEqual(await order(),[a.id,b.id,c.id]);
    await drag(c,a,'before');
    assert.deepEqual(await order(),[c.id,a.id,b.id]);
    await drag(c,b,'after');
    assert.deepEqual(await order(),[a.id,b.id,c.id]);
    await drag(a,b,'inside');
    assert.deepEqual(await order(),[b.id,c.id]);
    assert.ok(await name(a).isVisible());
    await page.getByTitle('立即同步',{exact:true}).click();
    await page.getByText('已同步',{exact:true}).waitFor();
    assert.equal(state.tasks[0].parentId,b.id);
    assert.equal(state.tasks[3].parentId,a.id);
    await drag(a,c,'after');
    assert.deepEqual(await order(),[b.id,c.id,a.id]);
    await drag(c,b,'inside');
    await page.waitForTimeout(350);
    if(!await card(c).evaluate(n=>n.open))await name(c).click();
    await card(c).locator('.project-settings>summary').first().click();
    await page.getByLabel('所属项目：整理素材',{exact:true}).selectOption('');
    await page.waitForFunction(()=>document.querySelectorAll('.projects-list > .project-card').length===3);
    await page.getByTitle('立即同步',{exact:true}).click();
    await page.getByText('已同步',{exact:true}).waitFor();
    assert.equal(state.tasks[0].parentId,null);
    assert.equal(state.tasks[2].parentId,null);
    const saved=await order();
    await page.reload();
    await page.getByRole('navigation').getByRole('button',{name:'项目管理'}).click();
    await name(a).waitFor();
    assert.deepEqual(await order(),saved);
    assert.deepEqual(errors,[]);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    console.log(width,'reorder, nest, restore, cancel and reload passed');
    await page.close();
  }
} finally { await browser.close(); }
