import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// A single-user snapshot makes bulk changes and optimistic concurrency atomic.
export const planner = sqliteTable("planner", {
  id: integer("id").primaryKey(),
  revision: integer("revision").notNull().default(0),
  tasks: text("tasks").notNull().default("[]"),
});

export const workDays = sqliteTable("work_days", {
  day: text("day").primaryKey(),
  revision: integer("revision").notNull().default(0),
  intervals: text("intervals").notNull().default("[]"),
});

export const dotAuthorization = sqliteTable("dot_authorization", {
  credential: text("credential").primaryKey(),
  stage: text("stage").notNull(),
  challenge: text("challenge").notNull(),
  resource: text("resource").notNull(),
  refresh: text("refresh"),
  expires: integer("expires").notNull(),
  refreshExpires: integer("refresh_expires").notNull(),
});
