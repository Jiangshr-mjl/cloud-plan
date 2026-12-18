import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { Miniflare } from "miniflare";
import { dotRequest } from "../lib/dot-server";
import { handlePlanner, hashKey } from "../lib/api";
import { plannerStore } from "../lib/planner-store";
import { beijingDate } from "../lib/planner";

test("Dot OAuth, six daily tools, shared planner conflicts and revocation", async (t) => {
  const worker = new Miniflare({
    modules: true,
    script: "export default {fetch(){return new Response()}}",
    d1Databases: ["DB"],
  });
  t.after(() => worker.dispose());
  const db = (await worker.getD1Database("DB")) as unknown as D1Database;
  for (const file of ["0000_complete_vanisher", "0002_dot_authorization"]) {
    await db
      .prepare(
        await readFile(
          new URL("../drizzle/" + file + ".sql", import.meta.url),
          "utf8",
        ),
      )
      .run();
  }
  const origin = "https://planner.example",
    resource = origin + "/api/dot/mcp",
    key = randomUUID(),
    env = { DB: db, PLANNER_KEY_HASH: await hashKey(key) };
  const send = (path: string, init: RequestInit = {}) =>
    dotRequest(new Request(origin + path, init), env);
  const form = (values: Record<string, string>) => ({
    method: "POST",
    headers: { Origin: origin },
    body: new URLSearchParams(values),
  });
  const callback = "https://chatgpt.com/connector_platform_oauth_redirect";
  const reg = async (redirect: string) =>
    send("/oauth/register", {
      method: "POST",
      body: JSON.stringify({
        redirect_uris: [redirect],
        token_endpoint_auth_method: "none",
      }),
    });
  assert.equal((await reg("https://example.com")).status, 400);
  const { client_id } = (await (await reg(callback)).json()) as {
    client_id: string;
  };
  const verifier = randomUUID() + randomUUID();
  const params = new URLSearchParams({
    client_id,
    redirect_uri: callback,
    state: "state",
    resource,
    response_type: "code",
    scope: "planner.daily",
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  const grant = async () => {
    const path = "/oauth/authorize?" + params;
    assert.equal((await send(path)).status, 200);
    assert.equal(
      (await send(path, form({ key: "wrong" }))).headers.get("Location"),
      null,
    );
    const res = await send(path, form({ key }));
    const redirect = new URL(res.headers.get("Location")!);
    assert.equal(redirect.searchParams.get("iss"), origin);
    assert.equal(redirect.searchParams.get("state"), "state");
    const values = {
      client_id,
      redirect_uri: callback,
      code: redirect.searchParams.get("code")!,
      code_verifier: verifier,
      grant_type: "authorization_code",
      resource,
    };
    assert.equal(
      (
        await send(
          "/oauth/token",
          form({ ...values, code_verifier: verifier + "x" }),
        )
      ).status,
      400,
    );
    const token = await send("/oauth/token", form(values));
    assert.equal(token.status, 200);
    assert.equal((await send("/oauth/token", form(values))).status, 400);
    return (await token.json()) as {
      access_token: string;
      refresh_token: string;
    };
  };
  let token = await grant();
  const rpc = (method: string, params: unknown) =>
    send("/api/dot/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token.access_token,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
  const call = async (name: string, args: unknown, shouldFail = false) => {
    const res = await rpc("tools/call", { name, arguments: args });
    assert.equal(res.status, 200);
    const { result } = (await res.json()) as {
      result: { isError?: boolean; content: { text: string }[] };
    };
    assert.equal(!!result.isError, shouldFail, result.content[0].text);
    return shouldFail
      ? result.content[0].text
      : JSON.parse(result.content[0].text);
  };
  assert.equal(
    (
      (await (await rpc("tools/list", {})).json()) as {
        result: { tools: unknown[] };
      }
    ).result.tools.length,
    6,
  );
  const day = beijingDate(),
    id = randomUUID(),
    other = randomUUID(),
    habit = randomUUID();
  await call("create_task", { id, title: "读书", date: "2026-12-04" });
  await call("create_task", { id: other, title: "读书", date: "2026-12-04" });
  const found = await call("query_tasks", { query: "读书" });
  assert.equal(found.total, 2);
  await t.test("Sites owner and independent OAuth are isolated", async () => {
    const hostedEnv = { ...env, SITES_MCP_OWNER_EMAIL: "owner@example.org" };
    const identity = {
      "oai-authenticated-user-id": "site-user",
      "oai-authenticated-user-email": "Owner@example.org",
    };
    const invoke = (
      headers: Record<string, string>,
      path = "/mcp",
      method = "tools/call",
      config: Cloudflare.Env = hostedEnv,
      params: unknown = { name: "query_tasks", arguments: { id } },
    ) => dotRequest(new Request(origin + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }), config);
    for (const path of ["/mcp", "/api/dot/mcp"]) {
      const listing = await (await invoke({}, path, "tools/list")).json() as {
        result: { tools: { securitySchemes?: unknown }[] }
      };
      assert.equal(listing.result.tools.length, 6);
      for (const tool of listing.result.tools)
        assert.deepEqual(tool.securitySchemes, path === "/mcp" ? undefined :
          [{ type: "oauth2", scopes: ["planner.daily"] }]);
    }
    const deniedHeaders: Record<string, string>[] = [
      {}, { Authorization: "Bearer " + token.access_token },
      { ...identity, "oai-authenticated-user-id": "" },
      { ...identity, "oai-authenticated-user-email": "other@example.org" },
      { ...identity, Origin: "https://other.example" },
    ];
    for (const headers of deniedHeaders) {
      const denied = await invoke(headers);
      assert.equal(denied.status, 403);
      assert.equal(denied.headers.has("WWW-Authenticate"), false);
    }
    assert.equal((await invoke(identity, "/mcp", "tools/call", env)).status, 403);
    assert.equal((await invoke(identity, "/mcp", "tools/call", {
      ...hostedEnv, PLANNER_KEY_HASH: undefined,
    })).status, 503);
    const external = await invoke(identity, "/api/dot/mcp");
    assert.equal(external.status, 401);
    assert.match(external.headers.get("WWW-Authenticate")!, /oauth-protected-resource\/api\/dot\/mcp/);
    const query = await invoke(identity);
    assert.equal(query.status, 200);
    const data = await query.json() as { result: { content: { text: string }[] } };
    assert.equal(JSON.parse(data.result.content[0].text).tasks[0].id, id);
    const write = { name: "create_task", arguments: { id: randomUUID(), title: "临时测试" } };
    assert.equal((await invoke({}, "/mcp", "tools/call", hostedEnv, write)).status, 403);
    assert.equal((await call("query_tasks", {})).revision, found.revision);
  });
  const web = async (revision: number, operation: unknown) => {
    const response = await handlePlanner(
      new Request(origin + "/api/planner", {
        method: "POST",
        headers: { "X-Planner-Key": key, "Content-Type": "application/json" },
        body: JSON.stringify({ revision, operation }),
      }),
      env.PLANNER_KEY_HASH,
      plannerStore(db),
    );
    assert.equal(response.status, 200);
  };
  await web(found.revision, {
    type: "edit",
    id,
    changes: { notes: "网页编辑" },
  });
  await call("edit_task", {
    id,
    changes: { title: "阅读" },
    expected: { title: "读书" },
    revision: found.revision,
  });
  const changed = await call("query_tasks", { id });
  assert.equal(changed.tasks[0].notes, "网页编辑");
  await web(changed.revision, {
    type: "schedule",
    ids: [id],
    date: "2026-12-05",
  });
  assert.match(
    await call(
      "schedule_task",
      { id, date: "2026-12-06", expectedDate: "2026-12-04" },
      true,
    ),
    /确认/,
  );
  const reread = await call("query_tasks", { id });
  assert.equal(reread.tasks[0].plannedDate, "2026-12-05");
  await call("schedule_task", {
    id,
    date: "2026-12-06",
    expectedDate: reread.tasks[0].plannedDate,
  });
  await call("complete_task", {
    id,
    revision: reread.revision,
    expectedCompletedAt: null,
  });
  await call("create_task", {
    id: habit,
    title: "散步",
    kind: "habit",
    date: day,
  });
  await call("check_habit", {
    id: habit,
    date: day,
    expectedStart: day,
    expectedChecked: false,
  });
  for (const name of ["delete", "import", "reorder"])
    await call(name, { id }, true);
  await call(
    "edit_task",
    { id, changes: { completedAt: null }, expected: {}, revision: 1 },
    true,
  );
  assert.equal(
    (await call("query_tasks", { id: habit })).tasks[0].habit.checks[0],
    day,
  );
  const browser = await handlePlanner(
    new Request(origin + "/api/planner", { headers: { "X-Planner-Key": key } }),
    env.PLANNER_KEY_HASH,
    plannerStore(db),
  );
  assert.ok(
    (
      (await browser.json()) as { tasks: { id: string; completedAt: string }[] }
    ).tasks.find((task) => task.id === id)?.completedAt,
  );
  const refresh = () =>
    send(
      "/oauth/token",
      form({
        client_id,
        grant_type: "refresh_token",
        resource,
        refresh_token: token.refresh_token,
      }),
    );
  const rotated = await refresh();
  assert.equal(rotated.status, 200);
  assert.equal((await refresh()).status, 400);
  assert.equal((await rpc("tools/call", {})).status, 401);
  token = (await rotated.json()) as typeof token;
  await call("query_tasks", {});
  await send("/oauth/manage", form({ key }));
  assert.equal((await refresh()).status, 400);
  assert.equal((await rpc("tools/call", {})).status, 401);
  token = await grant();
  assert.equal((await call("query_tasks", {})).total, 3);
});
