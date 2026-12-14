// With npm run dev running, run node --import tsx tests/quadrant-move.mjs. No requests reach the planner database.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { tasks } from "../scripts/ui-preview-fixtures.mjs";
import { applyOperation, promoteUrgency } from "../lib/planner.ts";

const browser = await chromium.launch({channel:"msedge"});
try {
  for (const width of [1360,820,390]) {
    const page=await browser.newPage({viewport:{width,height:900},reducedMotion:"reduce"});
    page.setDefaultTimeout(6000);
    let state={revision:1,tasks:structuredClone(tasks)};
    await page.route("**/api/work-time",r=>r.fulfill({json:{days:[]}}));
    await page.route("**/api/planner",async r=>{
      if(r.request().method()==="POST"){
        const {operation}=r.request().postDataJSON();
        state={revision:state.revision+1,tasks:promoteUrgency(applyOperation(state.tasks,operation,state.revision+1),state.revision+1)};
      }
      await r.fulfill({json:state});
    });
    await page.addInitScript(()=>localStorage.setItem("daylight.access-key","local-quadrant-drag-test-0000000000"));
    await page.goto("http://127.0.0.1:5173");
    await page.getByRole("navigation").getByRole("button",{name:"项目管理"}).click();
    await page.getByRole("button",{name:"子任务四象限"}).click();
    const button=page.getByRole("button",{name:"任务详情：整理三个代表项目",exact:true});
    await button.waitFor();
    await page.waitForTimeout(500);
    const nested=page.locator(".project-bubble .project-bubble .matrix-task-name");
    assert.ok(await nested.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=el.parentElement.getBoundingClientRect().right+1));
    if(width>640){
      const from=await button.boundingBox();
      const to=await page.locator('section[data-quadrant="0"] .quadrant-heading').boundingBox();
      await page.mouse.move(from.x+from.width/2,from.y+20);
      await page.mouse.down();
      await page.mouse.move(to.x+50,to.y+10,{steps:12});
      await page.locator('section[data-quadrant="0"].drop-target').waitFor();
      await page.mouse.up();
    } else {
      await button.press("Shift+Enter");
      await page.locator(".matrix-drop-options").getByRole("button",{name:"重要且紧急",exact:true}).click();
    }
    await page.locator('section[data-quadrant="0"]').getByRole("button",{name:"任务详情：整理三个代表项目",exact:true}).waitFor();
    await page.getByTitle("立即同步",{exact:true}).click();
    await page.getByText("已同步",{exact:true}).waitFor();
    const original=tasks.find(t=>t.title==="整理三个代表项目");
    const moved=state.tasks.find(t=>t.id===original.id);
    assert.equal(moved.urgent,true);
    assert.equal(moved.important,true);
    assert.equal(moved.parentId,original.parentId);
    assert.equal(moved.dueDate,original.dueDate);
    // The lower right was covered by the old mouse tray. This task is due tomorrow.
    const due = tasks.find(t=>t.title==="预约设备检修");
    const late = page.locator(`[data-task-id="${due.id}"] .matrix-task-name`);
    if (width > 740) {
      const from = await late.boundingBox();
      const to = await page.locator('section[data-quadrant="3"]').boundingBox();
      await page.mouse.move(from.x+from.width/2,from.y+20);
      await page.mouse.down();
      await page.mouse.move(to.x+60,to.y+to.height*.65,{steps:12});
      await page.locator('section[data-quadrant="3"].drop-target').waitFor();
      await page.mouse.up();
    } else {
      await late.press("Shift+Enter");
      await page.locator('.matrix-drop-options [data-quadrant="3"]').click();
    }
    const destination = page.locator(`section[data-quadrant="3"] [data-task-id="${due.id}"]`);
    await destination.waitFor();
    await page.getByTitle("立即同步",{exact:true}).click();
    await page.getByText("已同步",{exact:true}).waitFor();
    assert.equal(state.tasks.find(t=>t.id===due.id).urgent,false);
    await page.reload();
    await page.getByRole("navigation").getByRole("button",{name:"项目管理"}).click();
    await page.getByRole("button",{name:"子任务四象限"}).click();
    await destination.waitFor();
    await page.close();
    console.log(width,"nested title, quadrant change, saved association passed");
  }
} finally { await browser.close(); }
