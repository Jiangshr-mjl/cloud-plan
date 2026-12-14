// Run with npm run dev. All planner data is intercepted in this browser context.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { tasks, today } from "../scripts/ui-preview-fixtures.mjs";

const browser = await chromium.launch({ channel: "msedge" });
try {
  for (const width of [1440, 820, 390, 360]) {
    const page = await browser.newPage({ viewport: { width, height: 950 }, reducedMotion: "no-preference" });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("dialog", dialog => dialog.accept());
    await page.route("**/api/work-time", r => r.fulfill({ json: { days: [] } }));
    await page.route("**/api/planner", r => r.fulfill({ json: { revision: 1, tasks } }));
    await page.addInitScript(() => localStorage.setItem("daylight.access-key", "motion-browser-test-key-00000000"));
    await page.goto("http://127.0.0.1:5173");
    const days = page.locator(".week-strip button");
    const nav = page.locator("nav button");
    const settle = async () => {
      await page.evaluate(() => Promise.allSettled(document.getAnimations()
        .filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished)));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    };
    const verifyMarker = async selector => {
      await settle();
      const delta = await page.locator(selector).evaluate(track => {
        const button = track.querySelector('[aria-current="page"], [aria-pressed="true"]');
        const style = getComputedStyle(track, "::before");
        const marker = new DOMMatrix(style.transform);
        if (track.classList.contains("week-strip")) {
          const number = button.querySelector("strong").getBoundingClientRect();
          const origin = track.getBoundingClientRect();
          return Math.max(Math.abs(origin.x + parseFloat(style.left) + marker.e - number.x),
            Math.abs(origin.y + parseFloat(style.top) - number.y), Math.abs(parseFloat(style.width) - number.width));
        }
        return Math.max(Math.abs(marker.e - button.offsetLeft), Math.abs(marker.a * 100 - button.offsetWidth));
      });
      assert.ok(delta < 1, selector + " marker missed the active button");
    };

    await days.first().waitFor();
    await verifyMarker(".week-strip");
    await days.last().click();
    await days.first().click();
    await page.locator(`.week-strip [data-plan-date="${today}"]`).click();
    await verifyMarker(".week-strip");

    const checks = page.locator(".task-list .check-button");
    await checks.first().focus();
    await page.keyboard.press("Space");
    assert.equal(await checks.count(), 2);
    assert.equal(await page.locator(".daily-progress").getAttribute("aria-valuenow"), "50");
    await page.locator(".daily-completed > summary").click();
    await page.locator(".daily-completed .check-button").first().click();
    await settle();
    assert.equal(await checks.count(), 3);

    const add = page.locator(".page-heading .primary");
    await add.click();
    await page.keyboard.press("Escape");
    await page.locator(".daily-entry").waitFor({ state: "detached" });
    const edit = page.locator(".task-list .task-main").first();
    await edit.click();
    await page.keyboard.press("Escape");
    await edit.click();
    await page.getByRole("dialog").waitFor();
    await page.getByLabel("任务名称", { exact: true }).fill("快速重新打开");
    await settle();
    assert.equal(await page.getByRole("dialog").count(), 1);
    await page.keyboard.press("Escape");
    await page.locator("dialog").waitFor({ state: "detached" });

    await nav.nth(1).click();
    await verifyMarker("nav");
    for (const index of [1, 2, 0]) {
      await page.locator(".goal-view-switch button").nth(index).click();
      await verifyMarker(".goal-view-switch");
    }
    for (const index of [2, 3, 4, 0]) {
      await nav.nth(index).click();
      await verifyMarker("nav");
    }

    await page.emulateMedia({ reducedMotion: "reduce" });
    await days.nth(2).click();
    await page.locator(`.week-strip [data-plan-date="${today}"]`).click();
    await checks.first().click();
    await add.click();
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    await page.keyboard.press("Escape");
    await page.locator("dialog").waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    await page.close();
    console.log("PASS", width, "selection, completion, keyboard, interrupted dialog, views, reduced motion");
  }
} finally {
  await browser.close();
}
