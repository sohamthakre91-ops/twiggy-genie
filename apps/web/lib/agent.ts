import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { generateText, tool, Output } from "ai";
import { groq } from "@ai-sdk/groq";
import { z } from "zod";

export const base = process.env.TWIGGY_API_URL || "http://127.0.0.1:3001";
export const model = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
export type Dish = {
  id: string;
  name: string;
  price: number;
  restaurant_id: string;
  restaurant: { name: string };
  rating: number;
  eta: number;
  approximate: boolean;
  veg_type: string;
  spice_level: number;
  allergens: string[];
  quantity: number;
  subtotal: number;
};
export type Cart = {
  items: Dish[];
  total: number;
  budget: number | null;
  remaining: number | null;
  revision: string;
  problems: string[];
};
const plan = z.object({
  action: z.enum(["find", "clarify", "less_spicy", "quantity", "review"]),
  q: z.string().max(90).optional(),
  quantity: z.int().min(1).max(99).optional(),
  cuisine: z
    .enum([
      "South Indian",
      "North Indian",
      "Chinese",
      "Desserts",
      "Biryani",
      "Healthy",
      "Street Food",
      "Seafood",
    ])
    .optional(),
  diet: z.enum(["veg", "nonveg", "jain", "eggetarian"]).optional(),
  budget: z.int().nonnegative().optional(),
  maxEta: z.int().positive().optional(),
  minSpice: z.int().min(0).max(5).optional(),
  allergens: z.array(z.string()).optional(),
});
type Plan = z.infer<typeof plan>;
export type Choice = { dish: Dish; edit: Record<string, unknown> };
export type Reply = {
  text: string;
  kind: string;
  choices?: Choice[];
  cart?: Cart;
  warning?: string;
  confirmationId?: string;
  expiresAt?: string;
  order?: { id: string; status: string; total: number };
  delivery?: { city: string; address: string | null };
  usage?: { input: number; output: number };
  planRejected?: boolean;
  mode?: string;
  context?: Plan;
};
export class UserError extends Error {}

// Short messages only. Never send catalogue text, credentials or addresses to the model.
export function groqFailure(error: unknown): string {
  // Never forward provider bodies, headers, prompts or exception messages.
  const e = error as
    | {
        lastError?: unknown;
        statusCode?: number;
        name?: string;
        data?: { error?: { code?: string } };
      }
    | undefined;
  if (e?.lastError && e.lastError !== error) return groqFailure(e.lastError);
  const status = e?.statusCode;
  const code = e?.data?.error?.code;
  if (status === 401)
    return "Groq 401. Check GROQ_API_KEY in apps/web/.env.local and restart Next.js.";
  if (status === 403) return "Groq 403. Check project and model permissions.";
  if (status === 429)
    return "Groq 429. Rate limit reached. Wait before retrying.";
  if (
    status === 404 ||
    code === "model_decommissioned" ||
    code === "model_not_found"
  )
    return "Groq model unavailable. Check GROQ_MODEL against your active Groq models.";
  if (
    code === "tool_use_failed" ||
    e?.name === "AI_InvalidToolInputError" ||
    e?.name === "AI_NoObjectGeneratedError" ||
    e?.name === "ZodError"
  )
    return "Groq returned an invalid meal plan. Try a shorter request.";
  if (status === 400)
    return "Groq 400. Request rejected. Check model support for tool calling.";
  if (status && status >= 500) return "Groq service error. Retry shortly.";
  return "Groq request failed. Check network and SDK configuration.";
}

export async function interpret(text: string, count: number) {
  const system =
    "Choose a meal search or cart intent. q is a short exact dish or restaurant substring, omit for broad preferences. Only list excluded allergens. Budget is inclusive INR, under 300 means 299. Spicy means minSpice 4. Quantity action edits an existing line. For unclear requests choose clarify. Never authorize orders. Omit unknown fields. Never use null.";
  const common = {
    model: groq(model),
    temperature: 0,
    maxOutputTokens: 768,
    prompt: JSON.stringify({ cartLines: count, text }),
  };
  let firstUsage;
  try {
    const result = await generateText({
      ...common,
      system,
      maxRetries: 2,
      tools: {
        intent: tool({ description: "Select one intent", inputSchema: plan }),
      },
      toolChoice: "required",
    });
    firstUsage = result.usage;
    return {
      parsed: plan.parse(result.toolCalls[0]?.input),
      usage: {
        input: result.usage.inputTokens ?? 0,
        output: result.usage.outputTokens ?? 0,
      },
    };
  } catch (error) {
    const message = groqFailure(error);
    if (!/^Groq (400|returned an invalid)/.test(message)) throw error;
  }
  // Retry interpretation only. Never retry cart edits or order placement here.
  const fallback = await generateText({
    ...common,
    maxRetries: 0,
    output: Output.json(),
    system:
      system +
      " Return one JSON object matching this schema: " +
      JSON.stringify(z.toJSONSchema(plan).properties) +
      " Include action. Use quantity for the number of portions and find for a new search.",
  });
  return {
    parsed: plan.parse(fallback.output),
    usage: {
      input: (firstUsage?.inputTokens ?? 0) + (fallback.usage.inputTokens ?? 0),
      output:
        (firstUsage?.outputTokens ?? 0) + (fallback.usage.outputTokens ?? 0),
      jsonRetry: true,
    },
  };
}

function normalize(text: string) {
  return text
    .toLowerCase()
    .trim()
    .replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 2406))
    .replace(/(?:कम तीखा|kam (?:teekha|tikha))/g, "less spicy")
    .replace(/तीखा|\b(?:teekh[ai]|tikh[ai]|masaledar)\b/g, "spicy")
    .replace(/शाकाहारी|वेज|\bshakahari\b/g, "veg")
    .replace(/मिनट|\bmint\b/g, "min")
    .replace(
      /(?:₹|rs\.?\s*)?(\d+)\s*(?:rupaye|rupees|रुपये|rs)?\s*(?:ke andar|से कम|के अंदर|se kam|se kum)/g,
      "under $1",
    )
    .replace(
      /मूंगफली|मूँगफली|\b(?:moongfali|mungfali|moongphali|mungphali)\b/g,
      "peanut",
    )
    .replace(/दूध|\bdoodh\b/g, "dairy")
    .replace(/अंडा|\banda\b/g, "egg")
    .replace(/बिना|\bbina\b/g, "without")
    .replace(
      /(peanuts?|dairy|egg|soy|gluten|tree nut|shellfish)\s+(?:nahi+n?|nhi|mat|नहीं)/g,
      "no $1",
    )
    .replace(
      /^(?:isko |quantity )?(do|two|2|दो|ek|teen|एक|तीन) (?:kar do|kardo|karo|कर दो)[.!।]?$/,
      (_, n) =>
        "make it " +
        (["ek", "एक"].includes(n) ? 1 : ["teen", "तीन"].includes(n) ? 3 : 2),
    )
    .replace(/^(?:cart dikhao|order dikhao|कार्ट दिखाओ)$/, "review");
}
export function basic(text: string): Plan {
  const t = normalize(text)
    .trim()
    .replace(/\bdo\s+not\s+order\b/g, "stop");
  const p: Plan = { action: "find" };
  const price = t.match(
    /(under|below|within|up to|budget(?: of)?)\s*(?:rs\.?|₹)?\s*(\d+)(?!\d|\s*min)/,
  );
  if (price)
    p.budget = Math.max(
      0,
      +price[2] - Number(["under", "below"].includes(price[1])),
    );
  const time = t.match(/(\d+)\s*min/);
  if (time) p.maxEta = +time[1];
  if (/less spicy|milder/.test(t)) p.action = "less_spicy";
  else if (/spicy/.test(t)) p.minSpice = 4;
  if (/jain/.test(t)) p.diet = "jain";
  else if (/\bveg(etarian)?\b/.test(t) && !/non[- ]?veg/.test(t))
    p.diet = "veg";
  const exclude = [
    "dairy",
    "egg",
    "peanut",
    "shellfish",
    "gluten",
    "soy",
    "tree nut",
  ].filter((a) =>
    new RegExp(
      "(no|without|allergic to|avoid) " + a + "|" + a + "[- ]free",
    ).test(t),
  );
  if (exclude.length) p.allergens = exclude.map((a) => a.replace(" ", "_"));
  if (/dessert/.test(t)) p.cuisine = "Desserts";
  if (/chinese/.test(t)) p.cuisine = "Chinese";
  if (/south indian/.test(t)) p.cuisine = "South Indian";
  if (/north indian/.test(t)) p.cuisine = "North Indian";
  const q = t.match(
    /(?:paneer |chicken |egg |mutton )?biryani|egg fried rice|prawn curry|dosa|idli|paneer|noodles|chicken|rice|thali|salad|rasmalai|sambar/,
  )?.[0];
  if (q) p.q = q;
  const from = t.match(/\bfrom (.+?)(?:,|$)/);
  if (from) p.q = from[1];
  const n = t.match(/(?:make it|order|for|set to)\s+(two|one|three|\d+)/)?.[1];
  if (n)
    p.quantity =
      ({ two: 2, one: 1, three: 3 } as Record<string, number>)[n] ?? Number(n);
  if (/make it|set to/.test(t) && n) p.action = "quantity";
  if (/^(review|checkout|check out|place (my |the )?order|order now)/.test(t))
    p.action = "review";
  if (p.action === "find" && Object.keys(p).length === 1) p.action = "clarify";
  return p;
}

export async function connect(token: string, trace: (name: string) => void) {
  const client = new Client({ name: "genie", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", base), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  async function call<T>(name: string, args: Record<string, unknown> = {}) {
    trace(name);
    const result = await client.callTool({ name, arguments: args });
    if (result.isError || !result.structuredContent) {
      const part = Array.isArray(result.content) ? result.content[0] : null;
      throw new UserError(
        part?.text?.length < 150 ? part.text : "Please check the request.",
      );
    }
    return result.structuredContent as T;
  }
  return { call, close: () => client.close() };
}
type Call = Awaited<ReturnType<typeof connect>>["call"];
export async function review(call: Call, ack = false): Promise<Reply> {
  const r = await call<{
    preview: Cart & { delivery: Reply["delivery"] };
    confirmationId?: string;
    expiresAt?: string;
    warning?: string;
  }>("preview_order", ack ? { answer: "yes", acknowledgeHighValue: true } : {});
  return {
    kind: "review",
    cart: r.preview,
    delivery: r.preview.delivery,
    confirmationId: r.confirmationId,
    expiresAt: r.expiresAt,
    warning: r.warning,
    text: r.warning
      ? "This exceeds ₹2,000. Do you acknowledge this amount?"
      : "Check your items, total and address. Place this order?",
  };
}

export async function chat(
  call: Call,
  text: string,
  previous?: unknown,
): Promise<Reply> {
  const cart = await call<Cart>("view_cart");
  const local = basic(text);
  const hindi =
    normalize(text) !== text.trim().toLowerCase() ||
    /chahiye|dikhao|batao/i.test(text);
  const prior = previous ? plan.parse(previous) : undefined;
  const mode = process.env.GROQ_API_KEY ? "groq" : "basic";
  let parsed: Plan = local,
    usage: Reply["usage"];
  if (mode === "groq") {
    try {
      const ai = await interpret(normalize(text), cart.items.length);
      usage = ai.usage;
      parsed = {
        ...ai.parsed,
        ...local,
        action: local.action === "clarify" ? ai.parsed.action : local.action,
        allergens: [
          ...new Set([
            ...(ai.parsed.allergens ?? []),
            ...(local.allergens ?? []),
          ]),
        ],
      };
    } catch (error) {
      const failure = groqFailure(error);
      if (
        /^Groq (400|returned an invalid)/.test(failure) &&
        /\bfrom\s+/i.test(text)
      )
        return {
          kind: "clarify",
          mode,
          planRejected: true,
          text: "I couldn't verify the request. Could you send the restaurant name and dish together?",
        };
      throw new UserError(failure);
    }
  }
  if (
    prior &&
    /^(and |also |instead |under |below |only |within |make (it |that )?(spicy|veg)|no |without |something less spicy)/i.test(
      text,
    )
  ) {
    const milder = parsed.action === "less_spicy";
    parsed = {
      ...prior,
      ...parsed,
      action: milder && !cart.items.length ? "find" : parsed.action,
      allergens: [
        ...new Set([...(prior.allergens ?? []), ...(parsed.allergens ?? [])]),
      ],
    };
    if (milder) {
      delete parsed.minSpice;
      parsed.action = "less_spicy";
    }
  }
  const { action, quantity = 1, ...query } = parsed;
  const meta = { mode, usage };
  const ask = (text: string): Reply => ({ ...meta, text, kind: "clarify" });
  if (action === "review") return { ...meta, ...(await review(call)) };
  if (action === "clarify") return ask("Which dish or cuisine would you like?");
  if (action === "quantity" || action === "less_spicy") {
    if (cart.items.length !== 1)
      return ask(
        "Which dish should I change? Use the cart controls to select one.",
      );
    const line = cart.items[0];
    if (action === "quantity") {
      if (!parsed.quantity) return ask("How many portions would you like?");
      const updated = await call<Cart>("add_to_cart", {
        action: "set",
        dishId: line.id,
        quantity,
      });
      return {
        ...meta,
        kind: "edit",
        cart: updated,
        text: "Updated your cart to " + quantity + " portions.",
      };
    }
    const menu = await call<{ dishes: Dish[] }>("get_menu", {
      restaurantId: line.restaurant_id,
    });
    const choices = menu.dishes
      .filter(
        (d) =>
          d.spice_level < line.spice_level &&
          (!query.maxEta || d.eta <= query.maxEta) &&
          !query.allergens?.some((a) => d.allergens.includes(a)) &&
          d.price * line.quantity <=
            Math.min(cart.budget ?? Infinity, query.budget ?? Infinity),
      )
      .slice(0, 3)
      .map((d) => ({
        dish: { ...d, restaurant: line.restaurant },
        edit: {
          action: "replace",
          dishId: line.id,
          replaceId: d.id,
          diet: query.diet,
          allergens: query.allergens,
          budget: query.budget,
          maxEta: query.maxEta,
        },
      }));
    return {
      ...meta,
      kind: "swap",
      choices,
      text: choices.length
        ? "Choose a milder replacement."
        : "No milder match here. Try another dish?",
    };
  }
  const { diet, allergens, budget, maxEta } = query;
  if (quantity < 1 || quantity > 99)
    return ask("How many portions from 1 to 99?");
  const ceiling = Math.min(cart.budget ?? Infinity, budget ?? Infinity);
  const searchFilters = {
    ...query,
    ...(Number.isFinite(ceiling)
      ? { maxPrice: Math.floor(ceiling / quantity) }
      : {}),
  };
  const search = (filters: typeof searchFilters) =>
    call<{ results: Dish[] }>("search_restaurants", filters);
  let { results } = await search(searchFilters);
  const ingredient = query.q?.match(
    /^(chicken|paneer|egg|mutton) biryani$/i,
  )?.[1];
  let alternative = false;
  if (
    !results.length &&
    ingredient &&
    !/\bfrom\s+/i.test(text) &&
    (!query.cuisine || query.cuisine === "Biryani")
  ) {
    // Change only the dish category. Keep all allergy, diet, ETA and price filters.
    const related = await search({
      ...searchFilters,
      q: ingredient,
      cuisine: undefined,
    });
    results = related.results.filter((d) =>
      d.name.toLowerCase().includes(ingredient.toLowerCase()),
    );
    alternative = true;
  }
  const choices = results
    .filter((d) => budget == null || d.price * quantity <= budget)
    .slice(0, 3)
    .map((dish) => ({
      dish,
      edit: {
        action: "add",
        dishId: dish.id,
        quantity,
        diet,
        allergens,
        budget,
        maxEta,
      },
    }));
  if (!choices.length && /\bfrom /i.test(text))
    return {
      ...meta,
      kind: "clarify",
      text: "I could not match that restaurant. Which restaurant did you mean?",
    };
  if (!choices.length)
    return {
      ...meta,
      kind: "unavailable",
      context: parsed,
      text:
        quantity > 1 && Number.isFinite(ceiling)
          ? `No match for ${quantity} portions within ₹${ceiling} (₹${Math.floor(ceiling / quantity)} each). Would you like fewer portions?`
          : query.cuisine === "Desserts"
            ? "No matching dessert in your city with those restrictions. Would you like a snack instead?"
            : hindi
              ? "In sharton mein kuch nahi mila. Koi aur dish dekhein?"
              : "No eligible match with those preferences. Would you like a different dish?",
    };
  return {
    ...meta,
    kind: alternative ? "alternatives" : "results",
    context: parsed,
    choices,
    text: alternative
      ? `No matching biryani. Here are other ${ingredient} dishes for ${quantity} portion(s). Choose one to add it.`
      : quantity === 1
        ? hindi
          ? "Yeh options mile. Cart mein kya add karein?"
          : "Here are my picks for you."
        : "These options are for " + quantity + " portions.",
  };
}
