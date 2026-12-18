import { authorized, dotEndpoint, json, oauth, scope } from "./dot-oauth";
import { callDotTool, dotTools } from "./dot-tools";
import { plannerStore } from "./planner-store";

const oauthTools = dotTools.map((tool) => ({
  ...tool,
  securitySchemes: [{ type: "oauth2", scopes: [scope] }],
}));

// Only Sites' reserved /mcp route authenticates and injects these headers.
// A public Site visitor must never inherit the owner's planner access.
function isSiteOwner(request: Request, ownerEmail: string | undefined) {
  const owner = ownerEmail?.trim().toLowerCase();
  const id = request.headers.get("oai-authenticated-user-id")?.trim();
  const email = request.headers.get("oai-authenticated-user-email")?.trim();
  return !!owner && !!id && !id.includes(",") && email?.toLowerCase() === owner;
}

const paths = new Set([
  "/mcp",
  dotEndpoint,
  "/oauth/manage",
  "/oauth/authorize",
  "/oauth/token",
  "/oauth/register",
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource" + dotEndpoint,
]);
export function isDotPath(path: string) {
  return paths.has(path);
}

export async function dotRequest(request: Request, env: Cloudflare.Env) {
  try {
    const url = new URL(request.url);
    if (
      url.protocol !== "https:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
      return json({ error: "HTTPS required" }, 400);
    const hosted = url.pathname === "/mcp";
    if (!hosted && url.pathname !== dotEndpoint) return await oauth(request, env);
    if (request.method !== "POST")
      return new Response(null, { status: 405, headers: { Allow: "POST" } });
    if (
      request.headers.has("Origin") &&
      request.headers.get("Origin") !== url.origin
    )
      return json({ error: "Invalid origin" }, 403);
    if (!request.headers.get("Content-Type")?.startsWith("application/json"))
      return json({ error: "Expected JSON" }, 415);
    const rpc = (await request.json()) as {
      jsonrpc?: string;
      id?: number | string;
      method?: string;
      params?: { protocolVersion?: string; name?: string; arguments?: unknown };
    };
    const id = rpc?.id ?? null;
    const result = (value: unknown) =>
      json({ jsonrpc: "2.0", id, result: value });
    const error = (code: number, message: string) =>
      json({ jsonrpc: "2.0", id, error: { code, message } });
    if (rpc?.jsonrpc !== "2.0" || typeof rpc.method !== "string")
      return error(-32600, "Invalid request");
    if (id === null)
      return rpc.method.startsWith("notifications/")
        ? new Response(null, { status: 202 })
        : error(-32600, "Missing request ID");
    const capabilities = { tools: {} };
    switch (rpc.method) {
      case "server/discover":
        return result({
          supportedVersions: ["2026-07-28"],
          capabilities,
          serverInfo: { name: "cloud-plan", version: "1.0" },
        });
      case "initialize": {
        const versions = [
          "2026-07-28",
          "2025-11-25",
          "2025-06-18",
          "2025-03-26",
        ];
        const requested = rpc.params?.protocolVersion ?? "";
        return result({
          protocolVersion: versions.includes(requested)
            ? requested
            : versions[0],
          serverInfo: { name: "cloud-plan", version: "1.0" },
          capabilities,
          instructions:
            "只按用户明确要求修改。同名任务先列出候选。发生冲突时展示新值，等待确认。",
        });
      }
      case "ping":
        return result({});
      case "tools/list":
        return result({ tools: hosted ? dotTools : oauthTools });
      case "tools/call": {
        if (hosted) {
          if (!isSiteOwner(request, env.SITES_MCP_OWNER_EMAIL))
            return json({ error: "forbidden" }, 403);
          if (!env.DB || !/^[a-f0-9]{64}$/.test(env.PLANNER_KEY_HASH ?? ""))
            return json({ error: "temporarily_unavailable" }, 503);
        } else if (!env.DB || !(await authorized(request, env.DB))) {
          const challenge = `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource${dotEndpoint}", scope="${scope}"`;
          return Response.json(
            { error: "invalid_token" },
            {
              status: 401,
              headers: {
                "WWW-Authenticate": challenge,
                "Cache-Control": "no-store",
              },
            },
          );
        }
        if (typeof rpc.params?.name !== "string")
          return error(-32602, "Missing tool name");
        try {
          const output = await callDotTool(
            rpc.params.name,
            rpc.params.arguments ?? {},
            plannerStore(env.DB),
          );
          return result({
            content: [{ type: "text", text: JSON.stringify(output) }],
          });
        } catch (e) {
          const message =
            e instanceof Error && !/D1_|SQLITE|database/i.test(e.message)
              ? e.message
              : "暂时无法连接计划，请稍后重试。";
          return result({
            isError: true,
            content: [{ type: "text", text: message }],
          });
        }
      }
      default:
        return error(-32601, "Method not found");
    }
  } catch (e) {
    if (e instanceof SyntaxError)
      return json({ error: "invalid_request" }, 400);
    return json({ error: "temporarily_unavailable" }, 503);
  }
}
