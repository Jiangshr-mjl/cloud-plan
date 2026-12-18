import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { sorted, habitSchedule, applyOperation, backupSchema, beijingDate, weekStart, isDailyTask, makeBackup, promoteUrgency, quadrant, type Task, type Snapshot } from "../lib/planner";
import { handlePlanner, hashKey, type Store } from "../lib/api";
import { DailyQueue, type QueueState } from "../lib/daily-queue";

const now = "2026-10-19T12:00:00.000Z";
test("周计划按周一归属，跨月跨年稳定且不计入每日任务", () => {
  assert.equal(weekStart("2026-10-25"), "2026-10-19");
  assert.equal(weekStart("2026-10-26"), "2026-10-26");
  assert.equal(weekStart("2027-01-01"), "2026-12-28");
  const weekly = task({ kind: "weekly" });
  assert.equal(isDailyTask(weekly), false);
  assert.equal(backupSchema.safeParse(makeBackup([task({ kind: "weekly", plannedDate: "2026-10-20" })])).success, false);
  assert.equal(backupSchema.safeParse(makeBackup([task({ kind: "weekly", plannedDate: "bad" })])).success, false);
  const [moved] = applyOperation([weekly], { type: "schedule", ids: [weekly.id], date: "2027-01-01" }, 2, now);
  assert.equal(moved.plannedDate, "2026-12-28");
  const [done] = applyOperation([moved], { type: "complete", id: moved.id, done: true }, 3, now);
  assert.deepEqual(backupSchema.parse(makeBackup([done])).tasks, [done]);
  assert.equal(applyOperation([done], { type: "complete", id: done.id, done: false }, 4, now)[0].completedAt, null);
});
async function until(predicate: () => boolean) {
  for (let i = 0; i < 100; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
  assert.fail("Queue did not settle");
}
function creation(t: Task) { const value = { ...t }; return { type: "create" as const, task: value }; }
test("连续新增和排序立即投影，串行响应不会把界面退回旧顺序", async () => {
  const a = task(), b = task(); let server: Snapshot = { revision: 0, tasks: [] }; let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }); let first = true, active = 0, maxActive = 0;
  let current!: QueueState; const orders: string[][] = [];
  const queue = new DailyQueue(server, async payload => {
    if (!payload) return server;
    active++; maxActive = Math.max(maxActive, active);
    if (first) { first = false; await gate; }
    assert.equal(payload.revision, server.revision);
    server = { revision: server.revision + 1, tasks: applyOperation(server.tasks, payload.operation, server.revision + 1) };
    active--; return server;
  }, state => { current = state; orders.push([...state.snapshot.tasks].sort((x,y) => x.order-y.order).map(t => t.id)); }, 0);
  queue.enqueue(creation(a)); queue.enqueue(creation(b)); queue.enqueue({ type: "reorder", ids: [b.id, a.id] });
  assert.equal(server.tasks.length, 0); assert.equal(current.count, 3);
  const start = orders.length; assert.deepEqual(orders.at(-1), [b.id, a.id]);
  release(); await until(() => current.count === 0 && !current.active);
  assert.equal(maxActive, 1); assert.equal(server.revision, 3);
  for (const order of orders.slice(start)) assert.deepEqual(order, [b.id, a.id]);
});
test("响应丢失后重试确认已写入，不重复创建且继续后续队列", async () => {
  let server: Snapshot = { revision: 0, tasks: [] }, lost = true; let current!: QueueState; let posts = 0;
  const queue = new DailyQueue(server, async payload => {
    if (!payload) return server;
    posts++; assert.equal(payload.revision, server.revision);
    server = { revision: server.revision + 1, tasks: applyOperation(server.tasks, payload.operation, server.revision + 1) };
    if (lost) { lost = false; throw new Error("Response lost"); } return server;
  }, state => { current = state; }, 0);
  queue.enqueue(creation(task())); queue.enqueue(creation(task()));
  await until(() => !!current.error); assert.equal(current.snapshot.tasks.length, 2);
  await queue.retry(); await until(() => current.count === 0 && !current.active);
  assert.equal(posts, 2); assert.equal(server.tasks.length, 2);
});
test("队列冲突停止保存，显式加载最新后核对重试保留另一设备数据", async () => {
  const original = task(); let server: Snapshot = { revision: 1, tasks: [original] }; let current!: QueueState;
  const queue = new DailyQueue(server, async payload => {
    if (!payload) return server;
    if (payload.revision !== server.revision) throw Object.assign(new Error("Conflict"), { status: 409 });
    server = { revision: server.revision + 1, tasks: applyOperation(server.tasks, payload.operation, server.revision + 1) }; return server;
  }, state => { current = state; }, 0);
  server = { revision: 2, tasks: [{ ...original, title: "另一设备修改" }] };
  queue.enqueue(creation(task())); await until(() => !!current.error);
  await queue.retry(); assert.equal(current.conflict, true); assert.equal(server.revision, 2);
  await queue.reload(); assert.equal(current.count, 1); assert.equal(current.snapshot.tasks[0].title, "另一设备修改"); assert.equal(server.revision, 2);
  await queue.retry(); await until(() => current.count === 0 && !current.active);
  assert.equal(server.tasks[0].title, "另一设备修改"); assert.equal(server.tasks.length, 2);
});
test("全部计划变更立即显示，最后一次变更后满30秒才上传", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let server: Snapshot = { revision: 0, tasks: [] }; let current!: QueueState; let posts = 0;
  const a = task();
  const queue = new DailyQueue(server, async payload => {
    if (!payload) return server;
    posts++;
    server = { revision: server.revision + 1, tasks: applyOperation(server.tasks, payload.operation, server.revision + 1) };
    return server;
  }, state => { current = state; });
  queue.enqueue(creation(a));
  t.mock.timers.tick(29_000); assert.equal(posts, 0);
  queue.enqueue({ type: "edit", id: a.id, changes: { title: "更新标题" } });
  assert.equal(current.snapshot.tasks[0].title, "更新标题");
  t.mock.timers.tick(29_999); assert.equal(posts, 0);
  t.mock.timers.tick(1);
  await queue.flush();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(posts, 2); assert.equal(current.count, 0);
  queue.dispose();
});
test("上传中的新变更重新计时，旧响应保留本地最新内容", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let server: Snapshot = { revision: 0, tasks: [] }; let current!: QueueState; let posts = 0;
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  const a = task();
  const queue = new DailyQueue(server, async payload => {
    if (!payload) return server;
    posts++; if (posts === 1) await gate;
    server = { revision: server.revision + 1, tasks: applyOperation(server.tasks, payload.operation, server.revision + 1) }; return server;
  }, state => { current = state; });
  queue.enqueue(creation(a)); t.mock.timers.tick(30_000);
  queue.enqueue({ type: "schedule", ids: [a.id], date: "2026-11-01" });
  release(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.equal(posts, 1); assert.equal(current.snapshot.tasks[0].plannedDate, "2026-11-01");
  t.mock.timers.tick(29_999); assert.equal(posts, 1);
  t.mock.timers.tick(1); await Promise.resolve(); await Promise.resolve();
  assert.equal(posts, 2); assert.equal(current.count, 0); queue.dispose();
});
function task(overrides: Partial<Task> = {}): Task { return { id: randomUUID(), kind: "daily", parentId: null, title: "写引言", notes: "", plannedDate: "2026-10-19", dueDate: "2026-10-21", important: true, urgent: false, order: 1, completedAt: null, createdAt: now, updatedAt: now, version: 1, ...overrides }; }
test("关联子任务改期不复制、不改变截止日期或象限", () => {
  const goal = task({ kind: "goal", plannedDate: null }); const step = task({ kind: "step", parentId: goal.id });
  const next = applyOperation([goal, step], { type: "schedule", ids: [step.id], date: "2026-10-22" }, 2);
  assert.equal(next.length, 2); assert.equal(next[1].plannedDate, "2026-10-22"); assert.equal(next[1].dueDate, step.dueDate); assert.equal(quadrant(next[0]), 1);
  assert.equal(step.plannedDate, "2026-10-19");
});
test("实际完成时间、取消完成，以及长期任务确认", () => {
  const goal = task({ kind: "goal", plannedDate: null }); const step = task({ kind: "step", parentId: goal.id });
  assert.throws(() => applyOperation([goal, step], { type: "complete", id: goal.id, done: true }, 2));
  const done = applyOperation([goal, step], { type: "complete", id: step.id, done: true }, 2, now);
  assert.equal(done[1].completedAt, now); assert.equal(done[0].completedAt, null);
  assert.equal(applyOperation(done, { type: "complete", id: step.id, done: false }, 3)[1].completedAt, null);
});
test("删除长期任务同时删除子任务，其他任务保留", () => {
  const goal = task({ kind: "goal", plannedDate: null }); const step = task({ kind: "step", parentId: goal.id }); const other = task();
  assert.deepEqual(applyOperation([goal, step, other], { type: "delete", id: goal.id }, 2), [other]);
});
test("备份往返与非法关联、日期、重复 ID 校验", () => {
  const a = task(); assert.deepEqual(backupSchema.parse(makeBackup([a])).tasks, [a]);
  for (const items of [[a, a], [task({ plannedDate: "2026-02-30" })], [task({ kind: "step", parentId: randomUUID() })]]) assert.equal(backupSchema.safeParse(makeBackup(items)).success, false);
});
test("北京时间跨日", () => { assert.equal(beijingDate(new Date("2026-10-19T16:01:00Z")), "2026-10-20"); });
test("批量操作失败不部分修改", () => {
  const a = task(); assert.throws(() => applyOperation([a], { type: "schedule", ids: [a.id, randomUUID()], date: "2026-10-20" }, 2)); assert.equal(a.plannedDate, "2026-10-19");
});
test("紧急性按北京时间在 7 / 3 天边界升级，包含逾期，无日期不升级", () => {
  const cases: [boolean, string | null, boolean][] = [
    [true, "2026-10-28", false], [true, "2026-10-27", true],
    [false, "2026-10-24", false], [false, "2026-10-23", true],
    [false, "2026-10-20", true], [true, "2026-10-01", true],
    [true, null, false], [false, null, false],
  ];
  for (const [important, dueDate, urgent] of cases) {
    const original = task({ kind: "goal", plannedDate: null, important, dueDate });
    const [result] = promoteUrgency([original], 9, "2026-10-19T16:00:00.000Z");
    assert.equal(result.urgent, urgent); assert.equal(result.important, important);
    assert.equal(result.dueDate, dueDate); assert.equal(original.urgent, false);
    if (urgent) assert.equal(result.version, 9);
  }
});
test("自动升级跳过已完成及每日任务，不自动降级，重复执行不产生修改", () => {
  const items = [task({ kind: "goal", plannedDate: null, completedAt: now }), task(), task({ kind: "goal", plannedDate: null, urgent: true, dueDate: null })];
  assert.equal(promoteUrgency(items, 2, now), items);
  const first = promoteUrgency([task({ kind: "goal", plannedDate: null })], 2, now);
  assert.equal(promoteUrgency(first, 3, now), first);
});
function memory(): Store { let data: Snapshot = { revision: 0, tasks: [] }; return { async read() { return structuredClone(data); }, async write(expected, next) { if (data.revision !== expected) return false; data = structuredClone(next); return true; } }; }
const key = "test-only-" + "k".repeat(40);
test("读取自动升级原子保存，旧版本写入冲突，空截止日期可保存", async () => {
  const store = memory(); const hash = await hashKey(key);
  const goal = task({ kind: "goal", plannedDate: null, dueDate: "2000-01-01" });
  await store.write(0, { revision: 1, tasks: [goal] });
  const responses = await Promise.all([handlePlanner(req(), hash, store), handlePlanner(req(), hash, store)]);
  assert.deepEqual(responses.map(r => r.status), [200, 200]);
  assert.equal((await store.read()).revision, 2); assert.equal((await store.read()).tasks[0].urgent, true);
  assert.equal((await handlePlanner(req({ revision: 1, operation: { type: "edit", id: goal.id, changes: { title: "旧编辑" } } }), hash, store)).status, 409);
  const saved = await handlePlanner(req({ revision: 2, operation: { type: "edit", id: goal.id, changes: { dueDate: null, urgent: false } } }), hash, store);
  assert.equal(saved.status, 200); assert.equal((await store.read()).tasks[0].urgent, false);
});
test("保存时规则优先于拖动的非紧急选择", async () => {
  const store = memory(); const hash = await hashKey(key);
  const goal = task({ kind: "goal", plannedDate: null, dueDate: "2000-01-01", important: false });
  await store.write(0, { revision: 1, tasks: [goal] });
  const response = await handlePlanner(req({ revision: 1, operation: { type: "edit", id: goal.id, changes: { urgent: false } } }), hash, store);
  assert.equal(response.status, 200); assert.equal((await store.read()).tasks[0].urgent, true);
});
test("32 位密钥可验证，错误密钥及旧短密钥拒绝访问", async () => {
  const store = memory(); const shortKey = "Abcd2345".repeat(4);
  assert.equal((await handlePlanner(req(undefined, shortKey), await hashKey(shortKey), store)).status, 200);
  assert.equal((await handlePlanner(req(undefined, "Abcd2346".repeat(4)), await hashKey(shortKey), store)).status, 401);
  assert.equal((await handlePlanner(req(undefined, "Abcd2345"), await hashKey("Abcd2345"), store)).status, 401);
});
function req(body?: unknown, secret = key) { return new Request("https://planner.test/api/planner", { method: body ? "POST" : "GET", headers: { "X-Planner-Key": secret, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); }
test("无密钥、错误密钥、未配置服务均不访问数据库", async () => {
  const store: Store = { read: async () => { throw new Error("must not read"); }, write: async () => { throw new Error("must not write"); } }; const hash = await hashKey(key);
  assert.equal((await handlePlanner(req(undefined, ""), hash, store)).status, 401);
  assert.equal((await handlePlanner(req(undefined, "x".repeat(40)), hash, store)).status, 401);
  assert.equal((await handlePlanner(req(), undefined, store)).status, 503);
});
test("并发写入只能成功一次，旧版本返回 409", async () => {
  const store = memory(); const hash = await hashKey(key); const data = makeBackup([task()]);
  const body = { revision: 0, operation: { type: "import", backup: data } };
  const results = await Promise.all([handlePlanner(req(body), hash, store), handlePlanner(req(body), hash, store)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]); assert.equal((await store.read()).revision, 1);
  assert.equal((await handlePlanner(req(body), hash, store)).status, 409);
});
test("导入无效备份不修改已有数据；响应禁用缓存", async () => {
  const store = memory(); const hash = await hashKey(key);
  const result = await handlePlanner(req({ revision: 0, operation: { type: "import", backup: { ...makeBackup([task()]), schemaVersion: 2 } } }), hash, store);
  assert.equal(result.status, 400); assert.equal((await store.read()).revision, 0);
  assert.match((await handlePlanner(req(), hash, store)).headers.get("Cache-Control")!, /no-store/);
});

 test("习惯打卡幂等、补打、撤销、未来日期拒绝和备份恢复", () => {
 const today=beijingDate();const h=task({kind:'habit',plannedDate:today,dueDate:null,habit:{checks:[],reminder:'20:00'}});
 const checked=applyOperation([h],{type:'habitCheck',id:h.id,date:today,done:true},2);
 const again=applyOperation(checked,{type:'habitCheck',id:h.id,date:today,done:true},3);
 assert.deepEqual(again[0].habit?.checks,[today]);
 assert.deepEqual(backupSchema.parse(makeBackup(again)).tasks,again);
 assert.deepEqual(applyOperation(again,{type:'habitCheck',id:h.id,date:today,done:false},4)[0].habit?.checks,[]);
 const tomorrow=new Date(today+'T12:00Z');tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
 assert.throws(()=>applyOperation([h],{type:'habitCheck',id:h.id,date:tomorrow.toISOString().slice(0,10),done:true},5));
 assert.throws(()=>applyOperation([h],{type:'complete',id:h.id,done:true},5));
 const start=new Date(today+'T12:00Z');start.setUTCDate(start.getUTCDate()-20);const old=task({kind:'habit',plannedDate:start.toISOString().slice(0,10),dueDate:null,habit:{checks:[],reminder:null}});
 assert.equal(applyOperation([old],{type:'habitCheck',id:old.id,date:old.plannedDate!,done:true},2)[0].habit?.checks.length,1);
 start.setUTCDate(start.getUTCDate()-1);assert.throws(()=>applyOperation([old],{type:'habitCheck',id:old.id,date:start.toISOString().slice(0,10),done:true},2));
 });


test("周目标子任务创建、安排、完成与备份保留同一条关联记录", () => {
  const weekly = task({ kind: "weekly", plannedDate: "2026-10-19" });
  const step = task({ kind: "step", parentId: weekly.id, plannedDate: null });
  let items = applyOperation([weekly], creation(step), 2, now);
  assert.equal(isDailyTask(items[1]), true);
  for (const date of ["2026-10-20", "2026-10-20", "2026-10-22"]) {
    items = applyOperation(items, { type: "schedule", ids: [step.id], date }, 3, now);
    assert.equal(items.length, 2);
    assert.equal(items[1].plannedDate, date);
    assert.equal(items[1].parentId, weekly.id);
    assert.equal(items[1].dueDate, step.dueDate);
    assert.equal(items[0].plannedDate, "2026-10-19");
  }
  assert.throws(() => applyOperation(items, { type: "complete", id: weekly.id, done: true }, 4, now));
  const forced = applyOperation(items, { type: "complete", id: weekly.id, done: true, confirmIncomplete: true }, 4, now);
  assert.equal(forced[1].completedAt, null);
  items = applyOperation(items, { type: "complete", id: step.id, done: true }, 4, now);
  assert.equal(items[1].completedAt, now);
  assert.equal(items[0].completedAt, null);
  assert.deepEqual(backupSchema.parse(makeBackup(items)).tasks, items);
  assert.equal(applyOperation(items, { type: "complete", id: step.id, done: false }, 5, now)[1].completedAt, null);
  assert.deepEqual(applyOperation(items, { type: "delete", id: weekly.id }, 5, now), []);
});
test("子任务只允许关联长期任务或周目标，拒绝多层或其他类型关联", () => {
  const goal = task({ kind: "goal", plannedDate: null });
  const parents = [task(), task({ kind: "step", parentId: goal.id }), task({ kind: "habit", dueDate: null, habit: { checks: [], reminder: null } })];
  for (const parent of parents) {
    const existing = [goal, parent];
    assert.equal(backupSchema.safeParse(makeBackup(existing)).success, true);
    const child = task({ kind: "step", parentId: parent.id, plannedDate: null });
    assert.equal(backupSchema.safeParse(makeBackup([...existing, child])).success, false);
  }
});

test("多层项目保留关联、周目标不复制、删除清理全部后代且拒绝循环", () => {
 const root=task({kind:"goal",plannedDate:null}); const child=task({kind:"goal",parentId:root.id,plannedDate:null}); const leaf=task({kind:"step",parentId:child.id,plannedDate:null});
 const items=[root,child,leaf]; assert.deepEqual(backupSchema.parse(makeBackup(items)).tasks,items);
 const weekly=applyOperation(items,{type:"edit",id:root.id,changes:{weekDate:"2026-10-19"}},2,now);
 assert.equal(weekly.length,3); assert.equal(weekly[0].weekDate,"2026-10-19"); assert.equal(weekly[1].parentId,root.id);
 assert.throws(()=>applyOperation(items,{type:"complete",id:root.id,done:true},2,now));
 assert.deepEqual(applyOperation(items,{type:"delete",id:root.id},2,now),[]);
 assert.equal(backupSchema.safeParse(makeBackup([{...root,parentId:child.id},child,leaf])).success,false);
 assert.equal(promoteUrgency(items,2,now)[2].urgent,true);
 assert.throws(()=>applyOperation(items,{type:"edit",id:root.id,changes:{weekDate:"2026-10-20"}},2,now));
});

test("项目截止日期逐层补全和收紧，保留较早日期及任务关联", () => {
 const root=task({kind:"goal",plannedDate:null,dueDate:null});
 const early=task({kind:"goal",parentId:root.id,plannedDate:null,dueDate:"2026-11-05"});
 const late=task({kind:"goal",parentId:root.id,plannedDate:null,dueDate:"2026-12-01"});
 const blank=task({kind:"goal",parentId:late.id,plannedDate:null,dueDate:null});
 const leaf=task({kind:"step",parentId:early.id,dueDate:null});
 const lateLeaf=task({kind:"step",parentId:blank.id,dueDate:"2026-12-15"});
 const earlyLeaf=task({kind:"step",parentId:root.id,dueDate:"2026-11-01"});
 const equal=task({kind:"step",parentId:root.id,dueDate:"2026-11-10"});
 const other=task({kind:"goal",plannedDate:null,dueDate:null});
 const items=[lateLeaf,root,early,late,blank,leaf,earlyLeaf,equal,other];
 const result=applyOperation(items,{type:"edit",id:root.id,changes:{dueDate:"2026-11-10"}},9,now);
 const expected=["2026-11-10","2026-11-10","2026-11-05","2026-11-10","2026-11-10","2026-11-05","2026-11-01","2026-11-10",null];
 assert.deepEqual(result.map(t=>t.dueDate),expected);
 for(const [i,before] of items.entries()) {
   const changed=before.id===root.id || before.dueDate!==expected[i];
   assert.deepEqual(result[i],changed?{...before,dueDate:expected[i],updatedAt:now,version:9}:before);
 }
 assert.equal(root.dueDate,null);assert.equal(leaf.dueDate,null);
});

test("清空项目日期或编辑其他字段不改变下级日期，延后只补全空日期", () => {
 const root=task({kind:"goal",plannedDate:null,dueDate:"2026-11-10"});
 const child=task({kind:"step",parentId:root.id,dueDate:"2026-11-10"});
 const blank=task({kind:"step",parentId:root.id,dueDate:null});
 for(const changes of [{dueDate:null},{title:"改名"}]) {
   const result=applyOperation([root,child,blank],{type:"edit",id:root.id,changes},2,now);
   assert.deepEqual(result.slice(1),[child,blank]);
 }
 const later=applyOperation([root,child,blank],{type:"edit",id:root.id,changes:{dueDate:"2026-11-20"}},2,now);
 assert.equal(later[1].dueDate,"2026-11-10");assert.equal(later[2].dueDate,"2026-11-20");
});

test("编辑子项目只同步其后代，重复保存相同截止日期也能补全下级", () => {
 const root=task({kind:"goal",plannedDate:null,dueDate:"2026-11-20"});
 const child=task({kind:"goal",parentId:root.id,plannedDate:null,dueDate:"2026-11-10"});
 const leaf=task({kind:"step",parentId:child.id,dueDate:null,completedAt:now});
 const sibling=task({kind:"step",parentId:root.id,dueDate:null});
 const result=applyOperation([root,child,leaf,sibling],{type:"edit",id:child.id,changes:{dueDate:"2026-11-10"}},2,now);
 assert.deepEqual(result[0],root);assert.deepEqual(result[3],sibling);
 assert.equal(result[2].dueDate,"2026-11-10");assert.equal(result[2].completedAt,now);
});

test("项目移动保留后代与计划，拒绝循环和非项目目标", () => {
 const a=task({kind:"goal",plannedDate:null,weekDate:"2026-10-19"}), b=task({kind:"goal",plannedDate:null}), child=task({kind:"step",parentId:a.id}); const items=[a,b,child];
 const moved=applyOperation(items,{type:"moveProject",id:a.id,parentId:b.id},2,now);
 assert.equal(moved[0].parentId,b.id);assert.equal(moved[0].weekDate,a.weekDate);assert.deepEqual(moved[2],child);assert.equal(items[0].parentId,null);
 assert.throws(()=>applyOperation(moved,{type:"moveProject",id:b.id,parentId:a.id},3,now));
 assert.throws(()=>applyOperation(items,{type:"moveProject",id:a.id,parentId:a.id},3,now));
 assert.throws(()=>applyOperation(items,{type:"moveProject",id:a.id,parentId:child.id},3,now));
 assert.equal(applyOperation(moved,{type:"moveProject",id:a.id,parentId:null},3,now)[0].parentId,null);
});

test("手动切换象限在同步和重读后保留，修改截止日期后恢复自动紧急判断", async () => {
  const store = memory(), hash = await hashKey(key);
  const goal = task({ kind: "goal", plannedDate: null, dueDate: null });
  const step = task({ kind: "step", parentId: goal.id, dueDate: beijingDate(), urgent: true });
  await store.write(0, { revision: 1, tasks: [goal, step] });
  const edit = async (revision: number, changes: Partial<Task>) => {
    const response = await handlePlanner(req({ revision, operation: { type: "edit", id: step.id, changes } }), hash, store);
    assert.equal(response.status, 200);
    assert.equal((await handlePlanner(req(), hash, store)).status, 200);
    return (await store.read()).tasks[1];
  };
  assert.equal((await edit(1, { important: true, urgent: false, manualQuadrant: true })).urgent, false);
  assert.equal((await edit(2, { dueDate: step.dueDate, notes: "保持分类" })).urgent, false);
  const updated = await edit(3, { dueDate: "2000-01-01" });
  assert.equal(updated.manualQuadrant, undefined);
  assert.equal(updated.urgent, true);
  assert.equal(updated.parentId, goal.id);
});

test("上级项目收紧截止日期时，仅实际改期的子任务恢复自动判断", () => {
  const goal = task({ kind: "goal", dueDate: null, plannedDate: null });
  const a = task({ kind: "step", parentId: goal.id, manualQuadrant: true, dueDate: "2026-10-30" });
  const b = task({ kind: "step", parentId: goal.id, manualQuadrant: true, dueDate: "2026-10-20" });
  const changed = applyOperation([goal,a,b], { type: "edit", id: goal.id, changes: { dueDate: "2026-10-21" } }, 2, now);
  const result = promoteUrgency(changed, 2, now);
  assert.equal(result[1].urgent, true);
  assert.equal(result[1].manualQuadrant, undefined);
  assert.equal(result[2].urgent, false);
  assert.equal(result[2].manualQuadrant, true);
});

test("自然周、自然月按范围截断，跨年与闰日正确，同期不重复",()=>{
  const h=task({kind:"habit",plannedDate:"2023-12-31",dueDate:null,habit:{cycle:"week",endDate:"2024-03-02",checks:[],reminder:null}});
  const week=habitSchedule(h);
  assert.equal(week.first(1),"2024-01-01");
  assert.equal(week.last(0),"2023-12-31");
  const check=(t:Task,date:string,done=true)=>applyOperation([t],{type:"habitCheck",id:t.id,date,done},2)[0];
  const marked=check(check(h,"2024-01-03"),"2024-01-07");
  assert.deepEqual(marked.habit?.checks,["2024-01-03"]);
  assert.deepEqual(check(marked,"2024-01-01",false).habit?.checks,[]);
  assert.throws(()=>check(h,"2024-03-03"));
  h.habit!.cycle="month";
  const month=habitSchedule(h);
  assert.equal(month.total,4);
  assert.equal(month.last(2),"2024-02-29");
  assert.equal(month.last(3),"2024-03-02");
  const saved=check(check(h,"2024-02-10"),"2024-02-29");
  assert.deepEqual(promoteUrgency([saved],3)[0].habit?.checks,["2024-02-10"]);
  assert.throws(()=>applyOperation([saved],{type:"edit",id:h.id,changes:{plannedDate:"2024-02-11"}},3));
  assert.deepEqual(backupSchema.parse(makeBackup([saved])).tasks,[saved]);
});

test("不限次数与有限目标均只在连续漏掉两个完整周期后重启",()=>{
  for(const [cycle,start,one,two] of [
    ["day","2024-01-01","2024-01-03","2024-01-04"],
    ["week","2024-01-06","2024-01-15","2024-01-22"],
    ["month","2024-01-31","2024-03-31","2024-04-01"]
  ] as const){
    for(const target of [null,2,1]){
      const h=task({kind:"habit",plannedDate:start,dueDate:null,habit:{cycle,target,checks:[start],reminder:null}});
      const update=(day:string)=>promoteUrgency([h],5,day+"T00:00Z")[0];
      assert.equal(update(one),h);
      const reset=update(two);
      if(target===1)assert.equal(reset,h);
      else{
        assert.deepEqual(reset.habit?.checks,[]);
        assert.equal(reset.plannedDate,two);
        assert.equal(reset.habit?.target,target);
        assert.equal(backupSchema.parse(makeBackup([reset])).tasks[0].habit?.target,target);
      }
    }
  }
});
test("漏一期顺延，达标后不再重启，长时间离线重启保留当期新打卡",()=>{
  const h=task({kind:"habit",plannedDate:"2024-01-01",dueDate:null,habit:{cycle:"day",target:2,checks:["2024-01-01"],reminder:null}});
  assert.equal(habitSchedule(h,"2024-01-03").end,"2024-01-03");
  const done=applyOperation([h],{type:"habitCheck",id:h.id,date:"2024-01-03",done:true},2,"2024-01-03T00:00Z")[0];
  assert.equal(promoteUrgency([done],3)[0],done);
  const late=applyOperation([h],{type:"habitCheck",id:h.id,date:"2024-01-08",done:true},2,"2024-01-08T00:00Z")[0];
  assert.deepEqual(promoteUrgency([late],3,"2024-01-08T00:00Z")[0].habit?.checks,["2024-01-08"]);
});

test("项目拖动按目标前后插入，跨层级移动保留后代，拒绝过期位置",()=>{
  const goal=(order:number,parentId:string|null=null)=>task({kind:"goal",plannedDate:null,order,parentId});
  const a=goal(0),b=goal(1),c=goal(2),nested=goal(0,b.id),child=goal(0,a.id);
  const other=task({kind:"daily",order:0});
  const items=[a,b,c,nested,child,other];
  const roots=(rows:Task[])=>sorted(rows.filter(t=>t.kind==="goal"&&!t.parentId)).map(t=>t.id);
  const before=applyOperation(items,{type:"moveProject",id:c.id,parentId:null,insert:{anchorId:a.id,side:"before"}},2);
  assert.deepEqual(roots(before),[c.id,a.id,b.id]);
  const after=applyOperation(before,{type:"moveProject",id:a.id,parentId:b.id,insert:{anchorId:nested.id,side:"after"}},3);
  assert.deepEqual(sorted(after.filter(t=>t.parentId===b.id)).map(t=>t.id),[nested.id,a.id]);
  assert.deepEqual(after[4],child);
  assert.deepEqual(after[5],other);
  assert.throws(()=>applyOperation(after,{type:"moveProject",id:c.id,parentId:null,insert:{anchorId:a.id,side:"after"}},4));
  assert.throws(()=>applyOperation(after,{type:"moveProject",id:b.id,parentId:a.id,insert:{anchorId:child.id,side:"before"}},4));
  const restored=applyOperation(after,{type:"moveProject",id:a.id,parentId:null,insert:{anchorId:b.id,side:"after"}},4);
  assert.deepEqual(roots(restored),[c.id,b.id,a.id]);
});
