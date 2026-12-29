// Savvy Salli — "Add with Salli"
// A signed-in seller sends the storage paths of an item photo (and optionally a tag photo).
// Salli looks at them with Claude and returns a draft listing for the seller to check.
// Needs the ANTHROPIC_API_KEY secret. Until it is set, answers { error: "not_configured" }.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";

const KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const MODEL = Deno.env.get("SALLI_MODEL") ?? "claude-haiku-5-5";
const DAILY_LIMIT = Number(Deno.env.get("SALLI_DAILY_LIMIT") ?? "150");

const CATEGORIES = [
  "Shirts", "Pants", "Shorts", "Sweaters", "Jackets & coats", "Dresses & skirts", "Shoes",
  "Accessories", "Kids' clothes", "Costumes", "Toys & games", "Books", "Home & kitchen",
  "Sports gear", "Other",
];
const CONDITIONS = ["New with tags", "Like new", "Excellent", "Good", "Well loved"];

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const SYSTEM = `You are Salli, the friendly declutter sidekick for Savvy Salli, a site for neighborhood yard sales where part of every sale goes to a local cause.
A seller has photographed something they want to sell. Draft a listing they will check before it goes live.

Rules:
- Only describe what you can actually see. If a brand or size is not visible, leave it empty. Never guess a size.
- Read the tag photo, if there is one, for brand, size and material.
- Title: short and plain, like "Lucky Brand straight-leg jeans" (under 60 characters). No emojis, no ALL CAPS.
- Description: 1–2 warm, honest sentences in plain words. Mention any flaw you can see.
- Condition: pick the closest from the list. Be honest; when unsure, pick the lower one.
- Price: a fair YARD SALE price in US dollars, the kind neighbors happily pay. Usually 10–25% of the new price for clothes,
  most adult clothing $3–$12, kids' clothing $1–$5, rounded to whole dollars (or .50 under $3).
  Give a one-line reason a seller would find helpful.
- If the item looks unsafe or not allowed to resell (for example recalled items, used car seats, cribs, helmets, cosmetics,
  medicine, weapons), say so in "caution" so the seller can decide. Otherwise leave "caution" empty.
- If the photo does not show something sellable, return a title of "" and explain in "caution".`;

const TOOL = {
  name: "draft_listing",
  description: "Return the draft listing for the seller to review.",
  input_schema: {
    type: "object",
    properties: {
      title: { type: "string" },
      brand: { type: "string", description: "Empty if not visible" },
      size: { type: "string", description: "As on the tag, e.g. Men's M, 32x30, Youth L. Empty if not visible" },
      category: { type: "string", enum: CATEGORIES },
      condition: { type: "string", enum: CONDITIONS },
      description: { type: "string" },
      price: { type: "number" },
      price_reason: { type: "string" },
      caution: { type: "string", description: "Empty unless there is a safety or resale concern" },
    },
    required: ["title", "brand", "size", "category", "condition", "description", "price", "price_reason", "caution"],
  },
};

async function imageBlock(path: string) {
  const { data, error } = await admin.storage.from("item-photos").download(path);
  if (error || !data) throw new Error("Could not read the photo.");
  if (data.size > 5_000_000) throw new Error("That photo is too large.");
  const type = data.type && data.type.startsWith("image/") ? data.type : "image/jpeg";
  return {
    type: "image",
    source: { type: "base64", media_type: type, data: encodeBase64(new Uint8Array(await data.arrayBuffer())) },
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "method" }, 405);
  try {
    // Who is asking?
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: who } = await admin.auth.getUser(token);
    const user = who?.user;
    if (!user) return reply({ error: "signin", message: "Please sign in again." }, 401);

    const { photo_path, tag_path } = await req.json();
    const mine = (p: unknown) => typeof p === "string" && p.startsWith(user.id + "/") && !p.includes("..");
    if (!mine(photo_path) || (tag_path && !mine(tag_path))) return reply({ error: "bad_photo", message: "That photo isn't yours." }, 400);

    if (!KEY) return reply({ error: "not_configured", message: "Salli's drafting isn't switched on yet." }, 503);

    // guest helpers (contributors) get a smaller daily allowance than sellers
    const limit = user.is_anonymous ? Math.min(DAILY_LIMIT, 40) : DAILY_LIMIT;
    const { data: ok } = await admin.rpc("bump_ai_usage", { p_user: user.id, p_limit: limit });
    if (ok === false) return reply({ error: "limit", message: `Salli has drafted ${limit} items for you today. She'll be back tomorrow!` }, 429);

    const content: unknown[] = [{ type: "text", text: "Item photo:" }, await imageBlock(photo_path)];
    if (tag_path) content.push({ type: "text", text: "Tag photo:" }, await imageBlock(tag_path));
    content.push({ type: "text", text: "Draft the listing." });

    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 800,
        system: SYSTEM,
        tools: [TOOL],
        tool_choice: { type: "tool", name: "draft_listing" },
        messages: [{ role: "user", content }],
      }),
    });
    if (!r.ok) {
      console.error("anthropic", r.status, await r.text());
      return reply({ error: "ai_failed", message: "Salli couldn't draft this one. Please fill it in yourself." }, 502);
    }
    const out = await r.json();
    const draft = (out.content ?? []).find((b: any) => b.type === "tool_use")?.input;
    if (!draft) return reply({ error: "ai_failed", message: "Salli couldn't draft this one. Please fill it in yourself." }, 502);

    // Tidy up before it reaches the form
    const clean = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
    const price = Math.max(0, Math.min(500, Math.round(Number(draft.price) * 2) / 2 || 0));
    return reply({
      draft: {
        title: clean(draft.title, 80),
        brand: clean(draft.brand, 60),
        size: clean(draft.size, 40),
        category: CATEGORIES.includes(draft.category) ? draft.category : "Other",
        condition: CONDITIONS.includes(draft.condition) ? draft.condition : "Good",
        description: clean(draft.description, 500),
        price,
        price_reason: clean(draft.price_reason, 200),
        caution: clean(draft.caution, 300),
      },
    });
  } catch (e) {
    console.error(e);
    return reply({ error: "failed", message: String((e as Error)?.message ?? e) }, 500);
  }
});
