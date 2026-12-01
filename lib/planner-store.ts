import type { Store } from "./api";
import type { Task } from "./planner";
export function plannerStore(db: D1Database | undefined): Store {
  return {
    async read() {
      if (!db) throw new Error("Database unavailable");
      const row = await db
        .withSession("first-primary")
        .prepare("SELECT revision, tasks FROM planner WHERE id = 1")
        .first<{ revision: number; tasks: string }>();
      return row
        ? { revision: row.revision, tasks: JSON.parse(row.tasks) as Task[] }
        : { revision: 0, tasks: [] };
    },
    async write(expected, next) {
      if (!db) throw new Error("Database unavailable");
      // UPSERT guards both first-write races and subsequent concurrent edits.
      const result = await db
        .prepare(
          "INSERT INTO planner (id, revision, tasks) SELECT 1, ?, ? WHERE ? = 0 OR EXISTS (SELECT 1 FROM planner WHERE id = 1) ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, tasks = excluded.tasks WHERE planner.revision = ? RETURNING revision",
        )
        .bind(next.revision, JSON.stringify(next.tasks), expected, expected)
        .first();
      return result !== null;
    },
  };
}
