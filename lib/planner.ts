import { z } from "zod";

export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value && value >= "1900-01-01" && value <= "2200-12-31";
}, "日期无效");
export const taskSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["daily", "goal", "step", "weekly", "habit"]),
  habit: z.object({target:z.number().int().positive().nullable().optional(),endDate:dateSchema.optional(),cycle:z.enum(["day","week","month"]).optional(),checks:z.array(dateSchema),reminder:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable()}).strict().optional(),
  parentId: z.string().uuid().nullable(),
  title: z.string().trim().min(1, "请填写任务名称").max(160),
  notes: z.string().max(10000),
  plannedDate: dateSchema.nullable(),
  dueDate: dateSchema.nullable(),
  focusDate: dateSchema.nullable().optional(),
  weekDate: dateSchema.nullable().optional(),
  important: z.boolean(),
  urgent: z.boolean(),
  manualQuadrant: z.literal(true).optional(),
  order: z.number().int().nonnegative().max(1000000),
  completedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  version: z.number().int().nonnegative(),
}).strict();
export type Task = z.infer<typeof taskSchema>;
export type Snapshot = { revision: number; tasks: Task[] };
export const tasksSchema = z.array(taskSchema).max(10000).superRefine((tasks, ctx) => {
  const ids = new Set(tasks.map(t => t.id));
  const parents = new Set(tasks.filter(t => t.kind === "goal" || t.kind === "weekly").map(t => t.id));
  if (ids.size !== tasks.length) ctx.addIssue({ code: "custom", message: "任务 ID 重复" });
  for (const t of tasks) {
    if ((t.kind === "step" && (!t.parentId || !parents.has(t.parentId))) || (t.kind === "goal" && t.parentId !== null && !tasks.some(p => p.id === t.parentId && p.kind === "goal")) || (t.kind !== "step" && t.kind !== "goal" && t.parentId !== null)) ctx.addIssue({ code: "custom", message: "子任务关联无效" });
    if (t.weekDate && (t.kind !== "goal" || weekStart(t.weekDate) !== t.weekDate)) ctx.addIssue({code:"custom",message:"项目周目标日期无效"});
    const seen = new Set([t.id]); let parent = t.parentId;
    while (parent) { if (seen.has(parent)) { ctx.addIssue({code:"custom",message:"项目不能循环关联"}); break; } seen.add(parent); parent = tasks.find(p => p.id === parent)?.parentId ?? null; }
    if(t.kind === "habit") {
      if(!t.habit || !t.plannedDate || t.completedAt || t.dueDate) ctx.addIssue({code:"custom",message:"习惯数据无效"});
      if(t.habit && t.plannedDate) {
        const {end,index}=habitSchedule(t);
        const today=beijingDate();
        if((t.habit.target!==undefined && t.habit.endDate) || (t.habit.target!=null && t.habit.checks.length>t.habit.target) || end<t.plannedDate || end>"2200-12-31" || new Set(t.habit.checks.map(index)).size !== t.habit.checks.length ||
          t.habit.checks.some(d=>d<t.plannedDate! || d>end || d>today)) ctx.addIssue({code:"custom",message:"请保留已有打卡日期，每个周期只能打卡一次"});
      }
    } else if(t.habit) ctx.addIssue({code:"custom",message:"仅习惯可保存打卡记录"});
    if (t.kind === "daily" && !t.plannedDate) ctx.addIssue({ code: "custom", message: "每日任务需要计划日期" });
    if (t.kind === "weekly" && (!t.plannedDate || weekStart(t.plannedDate) !== t.plannedDate)) ctx.addIssue({ code: "custom", message: "周计划需要以周一作为所属周日期" });
    if (t.kind === "goal" && t.plannedDate) ctx.addIssue({ code: "custom", message: "请安排长期任务的子任务" });
  }
});
export const backupSchema = z.object({
  format: z.literal("daylight-planner"), schemaVersion: z.literal(1),
  exportedAt: z.string().datetime(), timezone: z.literal("Asia/Shanghai"), tasks: tasksSchema,
}).strict();
const editableSchema = taskSchema.pick({ title: true, notes: true, plannedDate: true, dueDate: true, focusDate: true, important: true, urgent: true, manualQuadrant: true, habit: true, weekDate: true }).partial().strict();
export const operationSchema = z.discriminatedUnion("type", [
  z.object({
    type:z.literal("moveProject"),id:z.string().uuid(),parentId:z.string().uuid().nullable(),
    insert:z.object({anchorId:z.string().uuid(),side:z.enum(["before","after"])}).strict().optional(),
  }).strict(),
  z.object({ type: z.literal("create"), task: taskSchema.omit({ manualQuadrant: true, createdAt: true, updatedAt: true, completedAt: true, version: true }) }).strict(),
  z.object({ type: z.literal("edit"), id: z.string().uuid(), changes: editableSchema }).strict(),
  z.object({ type: z.literal("complete"), id: z.string().uuid(), done: z.boolean(), confirmIncomplete: z.boolean().optional() }).strict(),
  z.object({type:z.literal("habitCheck"),id:z.string().uuid(),date:dateSchema,done:z.boolean()}).strict(),
  z.object({ type: z.literal("delete"), id: z.string().uuid() }).strict(),
  z.object({ type: z.literal("schedule"), ids: z.array(z.string().uuid()).min(1).max(10000), date: dateSchema }).strict(),
  z.object({ type: z.literal("reorder"), ids: z.array(z.string().uuid()).min(1).max(10000) }).strict(),
  z.object({ type: z.literal("import"), backup: backupSchema }).strict(),
]);
export type Operation = z.infer<typeof operationSchema>;
export const requestSchema = z.object({ revision: z.number().int().nonnegative(), operation: operationSchema }).strict();

export function applyOperation(tasks: Task[], op: Operation, revision: number, now = new Date().toISOString()): Task[] {
  const next = tasks.map(t => ({ ...t }));
  const find = (id: string) => { const task = next.find(t => t.id === id); if (!task) throw new Error("任务已不存在，请刷新后重试"); return task; };
  const touch = (task: Task) => { task.updatedAt = now; task.version = revision; };
  switch (op.type) {
    case "moveProject": {
      const project = find(op.id);
      if (project.kind !== "goal" || project.completedAt) throw new Error("只能移动进行中的项目");
      if (op.parentId) {
        const parent = find(op.parentId);
        if (parent.kind !== "goal" || parent.completedAt) throw new Error("请选择进行中的目标项目");
        if (parent.id === project.id || descendantIds(next,project.id).has(parent.id)) throw new Error("不能移入自身或下级项目");
      }
      // Resolve the destination and the insertion point in the same revision.
      const siblings = sorted(next.filter(t => t.id !== project.id && !t.completedAt &&
        t.parentId === op.parentId && (t.kind === "goal" || (op.parentId && t.kind === "step"))));
      let at = siblings.length;
      if (op.insert) {
        const {anchorId} = op.insert;
        const anchor = siblings.findIndex(t => t.id === anchorId && t.kind === "goal");
        if (anchor < 0) throw new Error("目标项目已变化，请重新拖动");
        at = anchor + (op.insert.side === "after" ? 1 : 0);
      } else if (project.parentId === op.parentId) break;
      project.parentId = op.parentId;
      // Only shift rows that collide at the insertion point. Other subtask
      // order values may also be used on a daily plan.
      project.order = at ? siblings[at-1].order + 1 : 0;
      touch(project);
      let previous = project.order;
      for (const sibling of siblings.slice(at)) {
        if (sibling.order > previous) break;
        sibling.order = ++previous;
        touch(sibling);
      }
      if (previous > 1000000) {
        siblings.splice(at, 0, project);
        siblings.forEach((t,i) => {
          if (t.order !== i) { t.order = i; touch(t); }
        });
      }
      break;
    }
    case "create":
      if (next.some(t => t.id === op.task.id)) throw new Error("任务已存在，请刷新核对，避免重复添加");
      next.push({ ...op.task, completedAt: null, createdAt: now, updatedAt: now, version: revision });
      break;
    case "edit": { const task = find(op.id); if(op.changes.habit && JSON.stringify(op.changes.habit.checks)!==JSON.stringify(task.habit?.checks)) throw new Error("请通过打卡按钮修改记录");
      const deadlineChanged = op.changes.dueDate !== undefined && op.changes.dueDate !== task.dueDate;
      Object.assign(task, op.changes);
      if (deadlineChanged || task.urgent || task.kind !== "step") delete task.manualQuadrant;
      touch(task);
      if (task.kind === "goal" && op.changes.dueDate) {
        const children = new Map<string, Task[]>();
        for (const child of next) {
          if (child.parentId && (child.kind === "goal" || child.kind === "step")) {
            const siblings = children.get(child.parentId) ?? [];
            siblings.push(child); children.set(child.parentId, siblings);
          }
        }
        const projects = [task], visited = new Set<string>();
        for (let i = 0; i < projects.length; i++) {
          const parent = projects[i];
          if (visited.has(parent.id) || !parent.dueDate) continue;
          visited.add(parent.id);
          for (const child of children.get(parent.id) ?? []) {
            if (!child.dueDate || child.dueDate > parent.dueDate) {
              child.dueDate = parent.dueDate; delete child.manualQuadrant; touch(child);
            }
            if (child.kind === "goal") projects.push(child);
          }
        }
      }
      break;
    }
    case "habitCheck": {
      const task=find(op.id); const date=beijingDate(new Date(now));
      if(task.kind!=="habit" || !task.habit || !task.plannedDate || op.date<task.plannedDate || op.date>habitSchedule(task,date).end || op.date>date) throw new Error("只能为计划内已到来的日期打卡");
      const {index}=habitSchedule(task);
      const checks=new Set(task.habit.checks);
      const existing=task.habit.checks.find(d=>index(d)===index(op.date));
      if(op.done && !existing) {
        if(task.habit.target!=null && checks.size>=task.habit.target) throw new Error("已达到打卡次数");
        checks.add(op.date);
      }
      if(!op.done && existing) checks.delete(existing);
      task.habit={...task.habit,checks:[...checks].sort()};touch(task);break;
    }
    case "complete": {
      const task = find(op.id);
      if(task.kind === "habit") throw new Error("请在习惯页面打卡");
      if (op.done && (task.kind === "goal" || task.kind === "weekly") && next.some(t => descendantIds(next, task.id).has(t.id) && !t.completedAt) && !op.confirmIncomplete) throw new Error("还有未完成子任务，请确认后再完成父任务");
      task.completedAt = op.done ? now : null; touch(task); break;
    }
    case "delete": { const ids = descendantIds(next, op.id); ids.add(op.id); return tasksSchema.parse(next.filter(t => !ids.has(t.id))); }
    case "schedule":
      for (const id of new Set(op.ids)) { const task = find(id); if (task.kind === "habit") throw new Error("请在习惯页面管理日期"); if (task.kind === "goal") throw new Error("请安排具体子任务"); task.plannedDate = task.kind === "weekly" ? weekStart(op.date) : op.date; touch(task); }
      break;
    case "reorder":
      if (new Set(op.ids).size !== op.ids.length) throw new Error("排序中有重复任务");
      op.ids.forEach((id, index) => { const task = find(id); task.order = index; touch(task); });
      break;
    case "import": return tasksSchema.parse(op.backup.tasks.map(t => ({ ...t, version: revision, updatedAt: now })));
  }
  return tasksSchema.parse(next);
}
export function beijingDate(date: Date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
export function weekStart(value: string) {
  const date = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(date.valueOf())) return value;
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}
export function isDailyTask(task: Task) { return task.kind === "daily" || task.kind === "step"; }
// Escalation is one-way: changing a deadline never silently downgrades urgency.
export function promoteUrgency(tasks: Task[], revision: number, now = new Date().toISOString()): Task[] {
  const today = beijingDate(new Date(now));
  let changed = false;
  const next = tasks.map(task => {
    if(task.kind==="habit" && task.habit && task.habit.target!==undefined && task.plannedDate){
      const {checks,target}=task.habit;
      const {index,first}=habitSchedule(task,today);
      // Count only closed periods. A late sync may already contain checks after a break.
      let previous=-1, restart=0;
      for(const slot of checks.map(index).sort((a,b)=>a-b)){
        const missed=slot-previous-1;
        if(missed>=2) restart=previous+1+2*Math.floor(missed/2);
        previous=slot;
      }
      const completed=target!==null && checks.filter(d=>index(d)>=restart).length>=target;
      const missed=index(today)-previous-1;
      if(!completed && missed>=2) restart=previous+1+2*Math.floor(missed/2);
      if(restart){
        changed=true;
        const plannedDate=first(restart);
        return {...task,plannedDate,habit:{...task.habit,checks:checks.filter(d=>d>=plannedDate)},version:revision,updatedAt:now};
      }
    }
    if ((task.kind !== "goal" && task.kind !== "step") || task.completedAt || task.urgent || task.manualQuadrant || !task.dueDate) return task;
    const days = (Date.parse(task.dueDate) - Date.parse(today)) / 86400000;
    if (days > (task.important ? 7 : 3)) return task;
    changed = true;
    return { ...task, urgent: true, version: revision, updatedAt: now };
  });
  return changed ? next : tasks;
}
export function sorted(tasks: Task[]) { return [...tasks].sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)); }
export function quadrant(task: Pick<Task, "important" | "urgent">) { return task.important ? (task.urgent ? 0 : 1) : (task.urgent ? 2 : 3); }
export function makeBackup(tasks: Task[]) { return { format: "daylight-planner" as const, schemaVersion: 1 as const, exportedAt: new Date().toISOString(), timezone: "Asia/Shanghai" as const, tasks }; }

export function habitDate(start:string,offset:number){const d=new Date(start+"T12:00:00Z");if(Number.isNaN(d.valueOf()))return start;d.setUTCDate(d.getUTCDate()+offset);return d.toISOString().slice(0,10);}

export function descendantIds(tasks: Task[], id: string) {
  const ids = new Set<string>(); const queue = [id];
  for (let i=0; i<queue.length; i++) for (const task of tasks) if (task.parentId === queue[i] && !ids.has(task.id) && task.id !== id) { ids.add(task.id); queue.push(task.id); }
  return ids;
}

// Older backups only stored a start date and 21 daily slots.
export function habitSchedule(task: Pick<Task,"plannedDate"|"habit">,today=beijingDate()) {
  const start=task.plannedDate!;
  const target=task.habit?.target;
  const cycle=task.habit?.cycle ?? "day";
  const anchor=cycle==="week" ? weekStart(start) : start;
  const month=(d:string)=>Number(d.slice(0,4))*12+Number(d.slice(5,7))-1;
  const step=cycle==="week" ? 7 : 1;
  const index=(d:string)=>cycle==="month" ? month(d)-month(start)
    : Math.floor((Date.parse(d)-Date.parse(anchor))/(86400000*step));
  const first=(i:number)=>{
    if(i===0)return start;
    if(cycle!=="month")return habitDate(anchor,i*step);
    const m=month(start)+i;
    return new Date(Date.UTC(Math.floor(m/12),m%12,1)).toISOString().slice(0,10);
  };
  // Legacy ranges keep their original end. A null target means ongoing.
  const checks=task.habit?.checks??[];
  const current=Math.max(0,index(today));
  const complete=target!=null && checks.length>=target;
  const latest=checks.reduce((n,d)=>Math.max(n,index(d)),-1);
  const elapsed=Math.max(current,latest+1);
  const slots=complete ? latest+1 : target===null ? 7*(Math.floor(current/7)+1)
    : elapsed+(target??0)-checks.length;
  const limit="2200-12-31";
  const end=target===undefined ? task.habit?.endDate ?? habitDate(start,20)
    : target===null || slots>index(limit) ? limit : habitDate(first(slots),-1);
  const total=target===null ? Math.min(slots,index(limit)+1) : index(end)+1;
  const goal=target===undefined ? total : target;
  const last=(i:number)=>i===total-1 && target!==null ? end : habitDate(first(i+1),-1);
  return {start,end,cycle,total,goal,index,first,last};
}

export function habitChecked(task:Task,date:string){
  const {index}=habitSchedule(task);
  const slot=index(date);
  return task.habit!.checks.some(d=>index(d)===slot);
}
