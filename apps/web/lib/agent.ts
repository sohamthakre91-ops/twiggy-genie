import { timer } from "../../../packages/commerce/timing.ts";
import { exclusions, labels } from "../../../packages/commerce/allergens.ts";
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
type Plan = z.infer<typeof plan> & {
  pending?: "quantity" | "less_spicy" | "allergy";
};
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
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/\bless than\b/g, "under")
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
// Parse exclusions independently of Groq, including lists and Hindi suffixes.
function chatExclusions(terms: string[]) {
  return exclusions(terms.map(term => {
    const name = term.trim().toLowerCase();
    if (/^groundnuts?$/.test(name)) return "peanut";
    if (/^(cashew|almond|walnut)s?$/.test(name)) return "tree_nut";
    if (name === "wheat") return "gluten";
    return name;
  }));
}

export function allergyTerms(text: string, unsupported = new Set<string>()) {
  // A comma after a meal request starts a separate allergy clause.
  const t = normalize(text)
    .replace(/\b(?:an |my )?allergy to\b/g, "allergic to")
    .replace(/(^|[.,!?]\s*)(?:allerg(?:y|ies)|intolerant)\s*:?\s+(?!to\b)/g, "$1allergic to ")
    .replace(/\bnot allergic to anything\b/g, ".")
    .replace(/\b([a-z]+) se dikkat hai\b/g, "$1 allergy")
    .replace(
      /\b(food|meal|lunch|dinner|breakfast|dishes?|dosa[s]?|idli|biryani|thali|salad|noodles|rice)\s*,/g,
      "$1. ",
    )
    .replace(
      /(,|\band\b)\s*(?=(?:i|i'm|please|without|no|avoid|spicy|veg|jain|under|show|order|find|in|with)\b)/g,
      ". ",
    );
  const found: string[] = [];
  let unresolved = false;
  const word = "(?:tree[ _-]nuts?|[a-z]+)";
  const list =
    word +
    "(?:(?:\\s*,\\s*(?:(?:and|or)\\s+)?|\\s+(?:and|or|aur)\\s+|\\s*[/&]\\s*)" +
    word +
    ")*";
  function collect(group: string, preference = false) {
    for (const term of group
      .split(/\s*(?:,|\/|&|\b(?:or|and|aur)\b)\s*/)
      .filter(Boolean)) {
      const names = chatExclusions([term]);
      if (names.every((a) => labels.includes(a))) found.push(...names);
      else if (preference) unsupported.add(term);
      else unresolved = true;
    }
  }
  for (const match of t.matchAll(
    new RegExp(
      "\\b(allergic to|allergies to|intolerant to|can['’]?t eat|cannot eat|without|avoid|no)\\s+(" +
        list +
        ")\\b",
      "g",
    ),
  ))
    collect(match[2], match[1] === "no" || match[1] === "without");
  for (const match of t.matchAll(
    new RegExp(
      "\\b(" +
        list +
        ")(?: se)?(?:\\s+(?:allerg(?:y|ies)|intoleran(?:t|ce))|[- ]free)\\b",
      "g",
    ),
  ))
    collect(match[1]);
  if (/\b(?:allerg(?:y|ies|ic)|intoleran(?:ce|t))\b/.test(t) && !found.length)
    unresolved = true;
  return { allergens: [...new Set(found)], unresolved };
}
export function mergePlan(local: Plan, model: Plan): Plan {
  const useModel =
    local.action === "clarify" ||
    (local.action === "find" &&
      ["quantity", "review", "less_spicy"].includes(model.action));
  return {
    ...model,
    ...local,
    action: useModel ? model.action : local.action,
    allergens: exclusions([
      ...(model.allergens ?? []),
      ...(local.allergens ?? []),
    ]),
  };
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
  const { allergens } = allergyTerms(t);
  if (allergens.length) p.allergens = allergens;
  if (/dessert/.test(t)) p.cuisine = "Desserts";
  if (/chinese/.test(t)) p.cuisine = "Chinese";
  if (/south indian/.test(t)) p.cuisine = "South Indian";
  if (/north indian/.test(t)) p.cuisine = "North Indian";
  const q = t.match(
    /(?:paneer |chicken |egg |mutton )?biryani|egg fried rice|prawn curry|masala dosa|dosa|idli|paneer|noodles|chicken|rice|thali|salad|rasmalai|sambar/,
  )?.[0];
  if (q) p.q = q;
  const from = t.match(/\bfrom (.+?)(?:,|$)/);
  if (from) p.q = from[1];
  const n =
    t.match(
      /\b(two|one|three|\d+)\s+(?=(?:masala |paneer |chicken )?(?:dosa|idli|biryani|thali|salad)s?\b)/,
    )?.[1] ??
    t.match(/(?:make it|order|for|set to)\s+(two|one|three|\d+)/)?.[1];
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
      // This POST-only endpoint always rejects the SDK's optional SSE probe.
      fetch: async (url, init) =>
        (init?.method ?? "GET").toUpperCase() === "GET"
          ? new Response(null, { status: 405, headers: { Allow: "POST" } })
          : fetch(url, init),
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  async function call<T>(name: string, args: Record<string, unknown> = {}) {
    trace(name);
    const result = await client
      .callTool({ name, arguments: args })
      .finally(timer("mcp.client", name));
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
  remember?: (names: string[], clarified: boolean) => Promise<string[]>,
): Promise<Reply> {
  const unsupported = new Set<string>();
  const stated = allergyTerms(text, unsupported);
  const reply = await respond(call, text, stated, unsupported, previous, remember);
  if (unsupported.size && !stated.unresolved)
    reply.text = `I can't filter out ${[...unsupported].join(", ")}. Please check with the restaurant. ${reply.text}`;
  return reply;
}

async function respond(
  call: Call,
  text: string,
  stated: ReturnType<typeof allergyTerms>,
  unsupported: Set<string>,
  previous?: unknown,
  remember?: (names: string[], clarified: boolean) => Promise<string[]>,
): Promise<Reply> {
  const prior = previous
    ? plan
        .extend({
          pending: z.enum(["quantity", "less_spicy", "allergy"]).optional(),
        })
        .parse(previous)
    : undefined;
  const local = basic(text);
  const answer = chatExclusions([normalize(text).replace(/[.!?]$/, "")]);
  const explicitAnswer = answer.every((a) => labels.includes(a));
  const pending = prior?.pending === "allergy";
  const known = stated.allergens.length
    ? stated.allergens
    : explicitAnswer && pending
      ? answer
      : [];
  const previousAllergies = prior?.allergens ?? [];
  const stored = remember
    ? await remember(
        [...known, ...(stated.unresolved ? ["unknown"] : [])],
        pending && explicitAnswer,
      )
    : [
        ...previousAllergies,
        ...known,
        ...(stated.unresolved || (pending && !known.length) ? ["unknown"] : []),
      ];
  const allergyQuestion = (values: string[]): Reply => ({
    kind: "clarify",
    text: "Which listed allergen should I exclude (peanut, tree nuts, dairy, egg, gluten, soy or shellfish)? I cannot verify unlisted allergens.",
    context: {
      action: "clarify",
      pending: "allergy",
      allergens: values.filter((a) => labels.includes(a)),
    },
  });
  if (stored.includes("unknown")) return allergyQuestion(stored);
  if (stored.length)
    local.allergens = exclusions([...stored, ...(local.allergens ?? [])]);
  if (pending && explicitAnswer) local.action = "clarify";
  const cart = await call<Cart>("view_cart");

  const hindi =
    normalize(text) !== text.trim().toLowerCase() ||
    /chahiye|dikhao|batao/i.test(text);

  const mode = process.env.GROQ_API_KEY ? "groq" : "basic";
  let parsed: Plan = local,
    usage: Reply["usage"];
  if (mode === "groq" && !prior?.pending) {
    try {
      const ai = await interpret(normalize(text), cart.items.length);
      usage = ai.usage;
      // A model may repeat an unsupported ingredient as an allergen.
      const model = ai.parsed;
      if (model.allergens)
        model.allergens = chatExclusions(model.allergens).filter(a => !unsupported.has(a));
      parsed = mergePlan(local, model);
      if (parsed.allergens?.some((a) => !labels.includes(a))) {
        await remember?.(["unknown"], false);
        return allergyQuestion(parsed.allergens);
      }
      if (parsed.allergens?.some((a) => !stored.includes(a)))
        await remember?.(parsed.allergens, false);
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
  if (
    (prior?.pending === "less_spicy" || prior?.pending === "quantity") &&
    !/^(?:review|checkout|order|find|show)\b/i.test(text)
  ) {
    const { pending, ...saved } = prior;
    parsed = { ...saved, action: prior.pending, allergens: local.allergens };
  }
  const { action, pending: ignored, quantity = 1, ...query } = parsed;
  const meta = { mode, usage };
  const ask = (text: string): Reply => ({
    ...meta,
    text,
    kind: "clarify",
    context: parsed,
  });
  if (action === "review") return { ...meta, ...(await review(call)) };
  if (action === "clarify") return ask("Which dish or cuisine would you like?");
  if (action === "quantity" || action === "less_spicy") {
    const target = normalize(text)
      .replace(/^(?:swap|replace|change|make)\s+/, "")
      .replace(/^the\s+/, "")
      .split(/\s+(?:for|with|less|milder|to)\b/)[0]
      .trim();
    const named =
      target &&
      !/^(it|that|something|less spicy|milder|make it two|this)$/.test(target);
    const candidates = cart.items.filter(
      (d) => named && d.name.toLowerCase().includes(target),
    );
    const specified =
      prior?.pending ||
      (/^(swap|replace)\s/i.test(text) && named) ||
      (local.q && !cart.items[0]?.name.toLowerCase().includes(local.q));
    const line =
      candidates.length === 1
        ? candidates[0]
        : cart.items.length === 1 && !specified
          ? cart.items[0]
          : undefined;
    if (!line)
      return {
        ...ask("Which dish should I change?"),
        context: { ...parsed, pending: action },
      };
    if (action === "quantity") {
      if (!parsed.quantity) return ask("How many portions would you like?");
      const updated = await call<Cart>("add_to_cart", {
        action: "set",
        allergens: query.allergens,
        budget: query.budget,
        diet: query.diet,
        maxEta: query.maxEta,
        dishId: line.id,
        quantity,
      });
      return {
        ...meta,
        kind: "edit",
        context: parsed,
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
          !cart.items.some((item) => item.id === d.id) &&
          d.spice_level < line.spice_level &&
          (!query.maxEta || d.eta <= query.maxEta) &&
          !query.allergens?.some((a) => d.allergens.includes(a)) &&
          (cart.total ?? line.subtotal ?? 0) -
            (line.subtotal ?? 0) +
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
      context: parsed,
      choices,
      text: choices.length
        ? "Choose a milder replacement."
        : "No milder match here. Try another dish?",
    };
  }
  const { diet, allergens, budget, maxEta } = query;
  if (quantity < 1 || quantity > 99)
    return ask("How many portions from 1 to 99?");
  const ceiling = Math.max(
    0,
    Math.min(cart.budget ?? Infinity, budget ?? Infinity) - (cart.total ?? 0),
  );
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
    .filter(
      (d) =>
        (!cart.items.length ||
          d.restaurant_id === cart.items[0].restaurant_id) &&
        d.price * quantity <= ceiling,
    )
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
