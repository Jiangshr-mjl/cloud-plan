declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    PLANNER_KEY_HASH?: string;
    SITES_MCP_OWNER_EMAIL?: string;
    BUCKET?: R2Bucket;
  }
}
