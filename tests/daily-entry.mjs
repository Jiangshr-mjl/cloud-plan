// node --import tsx tests/daily-entry.mjs (dev server on 5173, in-memory planner)
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { applyOperation, beijingDate, habitDate } from "../lib/planner.ts";

const browser = await chromium.launch({ channel: "msedge" });
try {
  for (const width of [1360, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    page.setDefaultTimeout(6000);
    const today = beijingDate();
    let state = { revision: 0, tasks: [] };
    const errors = [], prompts = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("dialog", async d => { prompts.push(d.message()); await d.accept(); });
    await page.route("**/api/work-time", r => r.fulfill({ json: { days: [] } }));
    await page.route("**/api/planner", async route => {
      if (route.request().method() === "POST") {
        const { operation, revision } = route.request().postDataJSON();
        assert.equal(revision, state.revision);
        state = { revision: revision + 1, tasks: applyOperation(state.tasks, operation, revision + 1) };
      }
      await route.fulfill({ json: state });
    });
    await page.addInitScript(() => localStorage.setItem("daylight.access-key", "daily-entry-test-key-000000000000"));
    await page.goto("http://127.0.0.1:5173");
    const entry = page.locator(".daily-entry");
    const title = entry.getByLabel("任务名称");
    const date = page.getByLabel("计划日期", { exact:true }).first();
    await page.locator(".daily-add").click();
    await title.press("Escape");
    await entry.waitFor({ state: "detached" });
    assert.equal(prompts.length, 0);
    await page.locator(".daily-paper .add-line").click();
    for (const name of ["写摘要", "复核图表"]) {
      await title.fill(name);
      await title.press("Enter");
      assert.equal(await title.inputValue(), "");
    }
    await title.fill("提交报告");
    await date.fill(habitDate(today, 1));
    await entry.locator("[aria-expanded]").click();
    assert.equal(await entry.getByLabel("计划日期").inputValue(), today);
    await entry.getByLabel("备注").fill("核实最终版本");
    await entry.getByLabel("截止日期").fill(habitDate(today, 2));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await entry.getByText("保存任务").click();
    await entry.waitFor({ state: "detached" });
    assert.equal(await page.locator(".task-list .task-row").count(), 3);
    assert.equal(state.revision, 0);
    await page.getByTitle("立即同步", {exact:true}).click();
    await page.getByText("已同步", {exact:true}).waitFor();
    assert.equal(state.revision, 3);
    assert.equal(state.tasks[2].notes, "核实最终版本");
    assert.equal(state.tasks[2].plannedDate, today);
    assert.equal(state.tasks[2].dueDate, habitDate(today, 2));
    await page.locator(".daily-add").click();
    await title.fill("待取消");
    await title.press("Escape");
    assert.equal(prompts.length, 1);
    assert.deepEqual(errors, []);
    await page.close();
    console.log("PASS", width, "quick entry, cancellation, dates and sync");
  }
} finally {
  await browser.close();
}
