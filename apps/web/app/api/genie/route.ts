import { NextRequest, NextResponse } from "next/server";
import {
  base,
  chat,
  connect,
  review,
  UserError,
  type Cart,
  type Reply,
} from "../../../lib/agent";
export const maxDuration = 60;
export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (
    (origin && new URL(origin).host !== req.headers.get("host")) ||
    !req.headers.get("content-type")?.startsWith("application/json")
  )
    return new Response(null, { status: 403 });
  const body = await req.json().catch(() => null);
  if (!body || JSON.stringify(body).length > 6000)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { action, data } = body;
  const token = req.cookies.get("twiggy")?.value;
  const respond = (value: object, status = 200) =>
    NextResponse.json(value, {
      status,
      headers: { "Cache-Control": "no-store" },
    });
  async function safety(
    op: string,
    allergens: string[] = [],
    clarified = false,
  ): Promise<string[]> {
    const response = await fetch(base + "/api/chat-safety", {
      method: "POST",
      cache: "no-store",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ op, allergens, clarified }),
    });
    if (!response.ok)
      throw new UserError("Could not verify allergy settings. Please retry.");
    return (await response.json()).allergens;
  }
  try {
    if (action === "logout") {
      if (token) await safety("logout").catch(() => {});
      const out = respond({});
      out.cookies.delete("twiggy");
      return out;
    }
    if (["login", "signup", "guest", "profile", "save"].includes(action)) {
      const profile = action === "profile" || action === "save";
      if (profile && !token) return respond({ error: "Sign in first" }, 401);
      const path = profile
        ? "profile"
        : action === "guest"
          ? "eval/token"
          : action;
      const r = await fetch(base + "/api/" + path, {
        method:
          action === "profile" ? "GET" : action === "save" ? "PUT" : "POST",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          ...(profile ? { Authorization: "Bearer " + token } : {}),
        },
        body: action === "profile" ? undefined : JSON.stringify(data),
      });
      const value = await r.json();
      if (!r.ok) return respond({ error: value.error }, r.status);
      const out = respond(
        profile
          ? {
              profile: value,
              mode: process.env.GROQ_API_KEY ? "Groq" : "Basic",
            }
          : { ok: true },
      );
      if (!profile)
        out.cookies.set("twiggy", value.token, {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          maxAge: 86400,
          path: "/",
        });
      return out;
    }
    if (!token) return respond({ error: "Sign in first" }, 401);
    if (action === "reset") {
      await safety("reset");
      return respond({ ok: true });
    }
    if (action === "memory" || action === "group") {
      const r = await fetch(base + "/api/" + action, {
        method: "POST",
        cache: "no-store",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(action === "group" ? data : {}),
      });
      return respond(await r.json(), r.status);
    }
    if (action === "browse") {
      const r = await fetch(base + "/api/restaurants/browse", {
        method: "POST",
        cache: "no-store",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ city: data?.city }),
      });
      if (!r.ok) return respond({ error: "Cannot load catalogue" }, r.status);
      return respond(await r.json());
    }
    const stream = new ReadableStream({
      async start(controller) {
        const send = (value: object) =>
          controller.enqueue(
            new TextEncoder().encode(JSON.stringify(value) + "\n"),
          );
        let session: Awaited<ReturnType<typeof connect>> | undefined;
        try {
          session = await connect(token, (name) => send({ tool: name }));
          const { call } = session;
          let result: Reply;
          switch (action) {
            case "picks": {
              const { results } = await call<{
                results: import("../../../lib/agent").Dish[];
              }>("search_restaurants", {});
              result = {
                kind: "picks",
                text: "",
                choices: results.map((dish) => ({
                  dish,
                  edit: { action: "add", dishId: dish.id, quantity: 1 },
                })),
              };
              break;
            }
            case "chat":
              result = await chat(
                call,
                String(data.text ?? data).slice(0, 600),
                data.context,
                (names, clarified) => safety("remember", names, clarified),
              );
              break;
            case "cart":
              result = {
                kind: "cart",
                text: "",
                cart: await call<Cart>("view_cart"),
              };
              break;
            case "edit":
              result = {
                kind: "edit",
                text: "Cart updated.",
                cart: await call<Cart>("add_to_cart", data),
              };
              break;
            case "review":
            case "ack":
              result = await review(call, action === "ack");
              break;
            case "place":
              result = {
                kind: "placed",
                text: "Order placed. You can track it here.",
                order: await call("place_order", data),
                cart: await call<Cart>("view_cart"),
              };
              break;
            case "menu": {
              const menu = await call<{
                restaurant: { name: string };
                dishes: import("../../../lib/agent").Dish[];
              }>("get_menu", { restaurantId: data.id });
              result = {
                kind: "menu",
                text: "Eligible menu · " + menu.restaurant.name,
                choices: menu.dishes.map((d) => ({
                  dish: { ...d, restaurant: menu.restaurant },
                  edit: {
                    ...data.edit,
                    action: "add",
                    dishId: d.id,
                    quantity: 1,
                  },
                })),
              };
              break;
            }
            case "track":
            case "cancel":
              result = {
                kind: action,
                text: action === "cancel" ? "Order cancelled." : "",
                order: await call(action + "_order", { orderId: data }),
              };
              break;
            default:
              throw new UserError("Unknown action");
          }
          if (result.text) send({ part: result.text });
          send({ result });
        } catch (e) {
          send({
            error:
              e instanceof UserError
                ? e.message
                : "Could not reach Twiggy. Retry or sign in again.",
          });
        } finally {
          await session?.close();
          controller.close();
        }
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-store, no-transform",
      },
    });
  } catch {
    return respond({ error: "API unavailable. Please retry." }, 502);
  }
}
