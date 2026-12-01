import { hashKey } from "./api";

export const dotEndpoint = "/api/dot/mcp";
export const scope = "planner.daily";
const callback = "https://chatgpt.com/connector_platform_oauth_redirect";
const clock = () => Math.floor(Date.now() / 1000);
const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const headers = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};
export function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers });
}
const invalid = (error = "invalid_request", status = 400) =>
  json({ error }, status);
const methods = ["none", "client_secret_basic", "client_secret_post"];
async function signature(key: string, value: string) {
  const signer = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return base64url(
    new Uint8Array(
      await crypto.subtle.sign("HMAC", signer, new TextEncoder().encode(value)),
    ),
  );
}
async function equal(a: string, b: string) {
  const [x, y] = await Promise.all([hashKey(a), hashKey(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}
function page(revoke: boolean, message = "") {
  const heading = revoke ? "管理 Dot 授权" : "授权 Dot 管理计划";
  const action = revoke ? "撤销 Dot 授权" : "允许日常管理";
  const body =
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    heading +
    " · Cloud Plan</title><style>*{box-sizing:border-box}body{background:#f6f8fc;color:#152f54;font:16px/1.6 system-ui;margin:0;padding:8vh 20px}main{margin:auto;max-width:460px;background:white;border:1px solid #dce5ef;border-radius:16px;padding:32px}h1{font-size:26px}label,input,button{display:block;width:100%}input,button{font:inherit;margin:8px 0 20px;padding:10px;border:1px solid #9aacc3;border-radius:8px}button{background:#2463db;color:white;font-weight:600}</style><main><b>Cloud Plan</b><h1>" +
    heading +
    "</h1><p>" +
    (revoke
      ? "撤销后，所有已连接的 Dot 凭证立即失效。"
      : "允许查询、新建、编辑、排期、完成任务和习惯打卡。你可以随时撤销授权。") +
    "</p>" +
    (message ? '<p role="status">' + message + "</p>" : "") +
    '<form method="post"><label>计划访问密钥<input type="password" name="key" autocomplete="current-password" required maxlength="256"></label><button>' +
    action +
    "</button></form></main></html>";
  return new Response(body, {
    headers: {
      ...headers,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    },
  });
}

export async function authorized(request: Request, db: D1Database) {
  const token = /^Bearer ([\w-]{43})$/i.exec(
    request.headers.get("Authorization") ?? "",
  )?.[1];
  if (!token) return false;
  return !!(await db
    .withSession("first-primary")
    .prepare(
      "SELECT 1 FROM dot_authorization WHERE credential=? AND stage='access' AND resource=? AND expires>?",
    )
    .bind(await hashKey(token), new URL(request.url).origin + dotEndpoint, clock())
    .first());
}

export async function oauth(request: Request, env: Cloudflare.Env) {
  const url = new URL(request.url),
    origin = url.origin,
    path = url.pathname,
    resource = origin + dotEndpoint;
  if (path.startsWith("/.well-known/") && request.method === "GET") {
    if (
      [
        "/.well-known/oauth-protected-resource",
        "/.well-known/oauth-protected-resource" + dotEndpoint,
      ].includes(path)
    )
      return json({
        resource,
        authorization_servers: [origin],
        scopes_supported: [scope],
        bearer_methods_supported: ["header"],
      });
    if (path === "/.well-known/oauth-authorization-server")
      return json({
        issuer: origin,
        authorization_endpoint: origin + "/oauth/authorize",
        token_endpoint: origin + "/oauth/token",
        registration_endpoint: origin + "/oauth/register",
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        token_endpoint_auth_methods_supported: methods,
        scopes_supported: [scope],
        code_challenge_methods_supported: ["S256"],
        authorization_response_iss_parameter_supported: true,
      });
  }
  const secret = env.PLANNER_KEY_HASH,
    db = env.DB;
  if (!secret || !/^[a-f0-9]{64}$/.test(secret) || !db)
    return invalid("temporarily_unavailable", 503);
  if (path === "/oauth/register" && request.method === "POST") {
    const body = (await request.json()) as {
      redirect_uris?: unknown;
      token_endpoint_auth_method?: string;
    };
    const method = body?.token_endpoint_auth_method ?? "client_secret_basic";
    if (
      JSON.stringify(body?.redirect_uris) !== JSON.stringify([callback]) ||
      !methods.includes(method)
    )
      return invalid("invalid_client_metadata");
    const prefix = method + "." + random();
    const client_id =
      prefix + "." + (await signature(secret, "client:" + prefix));
    return json(
      {
        client_id,
        redirect_uris: [callback],
        token_endpoint_auth_method: method,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        ...(method === "none"
          ? {}
          : {
              client_secret: await signature(secret, "secret:" + client_id),
              client_secret_expires_at: 0,
            }),
      },
      201,
    );
  }
  const revoke = path === "/oauth/manage";
  let p = url.searchParams;
  if (path === "/oauth/token" && request.method === "POST")
    p = new URLSearchParams(await request.text());
  const basic = request.headers
    .get("Authorization")
    ?.match(/^Basic ([A-Za-z0-9+/=]+)$/i);
  const [basicId, basicSecret] = basic ? atob(basic[1]).split(":") : [];
  const client = basicId ?? p.get("client_id") ?? "";
  const [method, nonce, mac] = client.split(".");
  if (
    !revoke &&
    (!methods.includes(method) ||
      client.split(".").length !== 3 ||
      !/^[\w-]{43}$/.test(nonce) ||
      !(await equal(
        mac,
        await signature(secret, "client:" + method + "." + nonce),
      )))
  )
    return invalid("invalid_client", 401);
  const now = clock();
  if (revoke || path === "/oauth/authorize") {
    const challenge = p.get("code_challenge") ?? "";
    if (
      !revoke &&
      (p.get("response_type") !== "code" ||
        p.get("redirect_uri") !== callback ||
        p.get("resource") !== resource ||
        (p.get("scope") ?? scope) !== scope ||
        p.get("code_challenge_method") !== "S256" ||
        !/^[\w-]{43}$/.test(challenge))
    )
      return invalid();
    if (request.method === "GET") return page(revoke);
    if (request.method !== "POST" || request.headers.get("Origin") !== origin)
      return invalid("access_denied", 403);
    const key = new URLSearchParams(await request.text()).get("key") ?? "";
    if (
      key.length < 32 ||
      key.length > 256 ||
      !(await equal(await hashKey(key), secret))
    )
      return page(revoke, "密钥无效，请重新输入。");
    if (revoke) {
      await db.prepare("DELETE FROM dot_authorization").run();
      return page(true, "已撤销全部 Dot 授权。");
    }
    const code = random();
    await db.batch([
      db
        .prepare("DELETE FROM dot_authorization WHERE refresh_expires<=?")
        .bind(now),
      db
        .prepare(
          "INSERT INTO dot_authorization (credential,stage,challenge,resource,expires,refresh_expires) VALUES (?,'code',?,?,?,?)",
        )
        .bind(
          await hashKey(client + ":" + code),
          challenge,
          resource,
          now + 300,
          now + 300,
        ),
    ]);
    const target = new URL(callback);
    target.searchParams.set("iss", origin);
    target.searchParams.set("code", code);
    if (p.has("state")) target.searchParams.set("state", p.get("state")!);
    return new Response(null, {
      status: 303,
      headers: { ...headers, Location: target.href },
    });
  }
  if (path !== "/oauth/token" || request.method !== "POST")
    return invalid("invalid_request", 404);
  const provided =
    method === "client_secret_basic" ? basicSecret : p.get("client_secret");
  if (
    method !== "none" &&
    !(await equal(provided ?? "", await signature(secret, "secret:" + client)))
  )
    return invalid("invalid_client", 401);
  const grant = p.get("grant_type");
  if (p.has("scope") && p.get("scope") !== scope)
    return invalid("invalid_scope");
  if (
    p.get("resource") !== resource &&
    !(grant === "refresh_token" && !p.has("resource"))
  )
    return invalid("invalid_target");
  const access = random(),
    refresh = random();
  const values = [
    await hashKey(access),
    await hashKey(client + ":" + refresh),
    now + 3600,
    now + 30 * 86400,
  ];
  let condition: string, binds: (string | number)[];
  if (grant === "authorization_code") {
    const verifier = p.get("code_verifier") ?? "";
    if (
      !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) ||
      p.get("redirect_uri") !== callback
    )
      return invalid("invalid_grant");
    condition = "stage='code' AND credential=? AND challenge=? AND expires>?";
    binds = [
      await hashKey(client + ":" + (p.get("code") ?? "")),
      base64url(
        new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(verifier),
          ),
        ),
      ),
      now,
    ];
  } else if (grant === "refresh_token") {
    condition = "stage='access' AND refresh=? AND refresh_expires>?";
    binds = [await hashKey(client + ":" + (p.get("refresh_token") ?? "")), now];
  } else return invalid("unsupported_grant_type");
  const row = await db
    .prepare(
      "UPDATE dot_authorization SET stage='access',credential=?,refresh=?,expires=?,refresh_expires=? WHERE resource=? AND " +
        condition +
        " RETURNING stage",
    )
    .bind(...values, resource, ...binds)
    .first();
  return row
    ? json({
        access_token: access,
        refresh_token: refresh,
        token_type: "Bearer",
        expires_in: 3600,
        scope,
      })
    : invalid("invalid_grant");
}
