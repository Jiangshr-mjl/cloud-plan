import { z } from "zod/v4";
import {
  applyOperation,
  habitChecked,
  beijingDate,
  dateSchema,
  promoteUrgency,
  weekStart,
  type Operation,
  type Task,
} from "./planner";
import type { Store } from "./api";

const date = z.iso.date();
const id = z.uuid();
const fields = z.strictObject({
  title: z.string().trim().min(1).max(160).optional(),
  notes: z.string().max(10000).optional(),
  important: z.boolean().optional(),
  urgent: z.boolean().optional(),
  dueDate: date.nullable().optional(),
});
const schemas = {
  query_tasks: z.strictObject({
    query: z.string().max(160).optional(),
    id: id.optional(),
    date: date.optional(),
    offset: z.int().nonnegative().default(0),
  }),
  create_task: z.strictObject({
    id,
    title: z.string().trim().min(1).max(160),
    kind: z.enum(["daily", "habit", "weekly", "goal", "step"]).default("daily"),
    date: date.optional(),
    parentId: id.optional(),
    notes: z.string().max(10000).default(""),
  }),
  edit_task: z.strictObject({
    id,
    changes: fields,
    expected: fields,
    revision: z.int().nonnegative(),
  }),
  schedule_task: z.strictObject({ id, date, expectedDate: date.nullable() }),
  complete_task: z.strictObject({
    id,
    expectedCompletedAt: z.string().nullable(),
    confirmIncomplete: z.boolean().optional(),
    revision: z.int().nonnegative(),
  }),
  check_habit: z.strictObject({
    id,
    date,
    expectedStart: date,
    expectedChecked: z.boolean(),
  }),
};
type Name = keyof typeof schemas;
const descriptions: Record<Name, string> = {
  query_tasks:
    "查询计划。按标题搜索或按 ID、计划日期过滤，每页 25 条。同名候选请用户选择；用查询得到的原值提交写入。",
  create_task:
    "按明确要求新建任务。生成 UUID，重试使用同一 UUID。日期按北京时间。",
  edit_task:
    "按明确要求编辑。expected 填写上次查询时每个被改字段的原值。截止日期可能影响项目子项。",
  schedule_task:
    "按明确要求为指定 ID 排期。expectedDate 是上次读取的 plannedDate。",
  complete_task:
    "按明确要求完成指定任务。有未完成子任务时，须用户明确同意才传 confirmIncomplete。",
  check_habit:
    "按明确要求对指定日期打卡。使用上次读取的习惯开始日期及当天打卡状态。",
};
export const dotTools = (Object.keys(schemas) as Name[]).map((name) => ({
  name,
  description: descriptions[name],
  inputSchema: z.toJSONSchema(schemas[name], { io: "input" }),
  annotations: {
    readOnlyHint: name === "query_tasks",
    destructiveHint: false,
    openWorldHint: false,
  },
  securitySchemes: [{ type: "oauth2", scopes: ["planner.daily"] }],
}));

const conflict = () => {
  throw new Error(
    "网页上的相关数据已变化。请重新查询，向用户展示新值并确认后再提交。",
  );
};

function operation(
  name: Name,
  args: unknown,
  tasks: Task[],
  revision: number,
): Operation {
  if (name === "create_task") {
    const a = schemas.create_task.parse(args);
    const day = a.date ?? beijingDate();
    return {
      type: "create",
      task: {
        id: a.id,
        title: a.title,
        notes: a.notes,
        kind: a.kind,
        parentId: a.parentId ?? null,
        important: false,
        urgent: false,
        order: tasks.length,
        dueDate: null,
        plannedDate:
          a.kind === "goal" ? null : a.kind === "weekly" ? weekStart(day) : day,
        ...(a.kind === "habit"
          ? { habit: { checks: [], reminder: null } }
          : {}),
      },
    };
  }
  const target = z.object({ id }).parse(args);
  const t = tasks.find((task) => task.id === target.id);
  if (!t) throw new Error("找不到任务，请重新查询");
  switch (name) {
    case "edit_task": {
      const a = schemas.edit_task.parse(args);
      const keys = Object.keys(a.changes) as (keyof typeof a.changes)[];
      if (
        !keys.length ||
        keys.length !== Object.keys(a.expected).length ||
        keys.some((k) => !(k in a.expected))
      )
        throw new Error("请提供所改字段的原值");
      if (
        keys.some((k) => t[k] !== a.expected[k]) ||
        (t.kind === "goal" && "dueDate" in a.changes && a.revision !== revision)
      )
        conflict();
      return { type: "edit", id: t.id, changes: a.changes };
    }
    case "schedule_task": {
      const a = schemas.schedule_task.parse(args);
      if (a.expectedDate !== t.plannedDate) conflict();
      return { type: "schedule", ids: [t.id], date: a.date };
    }
    case "complete_task": {
      const a = schemas.complete_task.parse(args);
      if (
        a.expectedCompletedAt !== t.completedAt ||
        (a.confirmIncomplete && a.revision !== revision)
      )
        conflict();
      if (t.completedAt) throw new Error("任务已完成");
      return {
        type: "complete",
        id: t.id,
        done: true,
        confirmIncomplete: a.confirmIncomplete,
      };
    }
    case "check_habit": {
      const a = schemas.check_habit.parse(args);
      if (
        a.expectedStart !== t.plannedDate ||
        a.expectedChecked !== (t.habit && habitChecked(t,a.date))
      )
        conflict();
      return {
        type: "habitCheck",
        id: t.id,
        date: dateSchema.parse(a.date),
        done: true,
      };
    }
    default:
      throw new Error("未知工具");
  }
}

export async function callDotTool(name: string, args: unknown, store: Store) {
  if (!Object.hasOwn(schemas, name)) throw new Error("没有此权限");
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await store.read();
    const revision = current.revision + 1;
    const refreshed = promoteUrgency(current.tasks, revision);
    if (refreshed !== current.tasks) {
      await store.write(current.revision, { revision, tasks: refreshed });
      continue;
    }
    if (name === "query_tasks") {
      const a = schemas.query_tasks.parse(args);
      const matches = current.tasks.filter(
        (t) =>
          (!a.id || t.id === a.id) &&
          (!a.query || t.title.includes(a.query)) &&
          (!a.date || t.plannedDate === a.date),
      );
      return {
        revision: current.revision,
        total: matches.length,
        tasks: matches.slice(a.offset, a.offset + 25),
      };
    }
    const op = operation(name as Name, args, current.tasks, current.revision);
    const tasks = promoteUrgency(
      applyOperation(current.tasks, op, revision),
      revision,
    );
    if (new TextEncoder().encode(JSON.stringify(tasks)).length > 1_500_000)
      throw new Error("任务容量已满");
    if (await store.write(current.revision, { revision, tasks })) {
      return { revision, id: z.object({ id }).parse(args).id };
    }
  }
  return conflict();
}
