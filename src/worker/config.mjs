import * as z from "zod";

const schema = z.object({
  BOT_OWNER_ID: z.coerce.number().int().positive().safe().optional(),
  BOT_TOKEN: z.string().regex(/^\d+:[\w-]+$/),
  WEBHOOK_SECRET: z.string().min(32).max(256).regex(/^[A-Za-z0-9_-]+$/),
  COC_TRANSPORT: z.enum(["direct", "royaleapi", "gateway", "disabled"]).default("direct"),
  COC_API_BASE_URL: z.url().default("https://api.clashofclans.com/v1"),
  COC_API_TOKEN: z.string().min(1).optional(),
  COC_GATEWAY_TOKEN: z.string().min(1).optional(),
  MINI_APP_URL: z.url().refine((value) => new URL(value).protocol === "https:").default("https://coc-clans-bot.loopnexo.workers.dev/app/"),
  SYNC_BATCH_SIZE: z.coerce.number().int().min(1).max(20).default(3)
}).superRefine((v, ctx) => {
  const url2 = new URL(v.COC_API_BASE_URL);
  if (url2.protocol !== "https:" || url2.username || url2.password || url2.search || url2.hash) {
    ctx.addIssue({ code: "custom", message: "Invalid API URL" });
  }
  if (v.COC_TRANSPORT === "direct" || v.COC_TRANSPORT === "royaleapi") {
    const allowedOrigin = v.COC_TRANSPORT === "direct" ? "https://api.clashofclans.com" : "https://cocproxy.royaleapi.dev";
    if (url2.origin !== allowedOrigin || url2.pathname.replace(/\/$/, "") !== "/v1" || !v.COC_API_TOKEN) {
      ctx.addIssue({ code: "custom", message: "Selected transport requires its pinned API URL and developer key" });
    }
  }
  if (v.COC_TRANSPORT === "gateway" && !v.COC_GATEWAY_TOKEN) {
    ctx.addIssue({ code: "custom", message: "Gateway credential required" });
  }
});
function readConfig(env) {
  const result = schema.safeParse(env);
  if (!result.success) throw new Error("invalid_configuration");
  return result.data;
}

export { readConfig };
