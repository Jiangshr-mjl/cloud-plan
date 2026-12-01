import { env } from "cloudflare:workers";
import { handlePlanner } from "@/lib/api";
import { plannerStore } from "@/lib/planner-store";

export const dynamic = "force-dynamic";
async function handler(request: Request) {
  return handlePlanner(request, env.PLANNER_KEY_HASH, plannerStore(env.DB));
}
export const GET = handler;
export const POST = handler;
