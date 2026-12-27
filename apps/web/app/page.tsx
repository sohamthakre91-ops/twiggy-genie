"use client";
import { Group, Voice, Usual } from "./bonus";
import { samples } from "./samples";
import { Tracker } from "./delivery";
import { acceptUpdate, finished } from "../lib/tracking";
import Explore from "./explore";
import { useState, useEffect, useRef, type FormEvent } from "react";
import {
  Search,
  Send,
  Salad,
  Soup,
  CookingPot,
  ConciergeBell,
  MapPin,
  ShoppingBag,
  ArrowUp,
  Minus,
  Plus,
  Leaf,
  Flame,
  Clock3,
  Star,
  UserRound,
  ArrowRight,
  X,
  Utensils,
  Check,
  LoaderCircle,
  LogOut,
} from "lucide-react";
import type { Cart, Reply, Choice } from "../lib/agent";
type Profile = {
  city: string;
  diet: string;
  budget: number | null;
  allergens: string[];
  address?: string;
  lat?: number;
  lng?: number;
};
type Msg = Reply & { prompt?: string; tools: string[] };
const guest = {
  city: "Bengaluru",
  diet: "veg",
  allergens: ["peanut"],
  budget: 500,
};
const suggestions = [
  ["South Indian breakfast", ConciergeBell],
  ["Spicy veg under ₹300", Flame],
  ["Biryani", CookingPot],
  ["Noodles", Soup],
  ["Salad", Salad],
] as const;
function photoIndex(name: string) {
  return [
    /dosa/i,
    /idli/i,
    /paneer/i,
    /biryani/i,
    /noodles/i,
    /salad/i,
    /gulab jamun/i,
    /pani puri/i,
    /thali/i,
  ].findIndex((r) => r.test(name));
}
function Plate({ name }: { name: string }) {
  const i = photoIndex(name);
  return (
    <span
      aria-hidden
      className="plate"
      style={
        i < 0
          ? {}
          : {
              backgroundImage: "url(/plates.webp)",
              backgroundPosition:
                (i % 3) * 50 + "% " + Math.floor(i / 3) * 50 + "%",
            }
      }
    >
      {i < 0 && <Utensils />}
    </span>
  );
}
const empty: Cart = {
  items: [],
  total: 0,
  budget: null,
  remaining: null,
  revision: "0",
  problems: [],
};
const send = (action: string, data?: unknown) =>
  fetch("/api/genie", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, data }),
  });
export default function Home() {
  const [p, setP] = useState<Profile>(),
    [mode, setMode] = useState(""),
    [modal, show] = useState(""),
    [busy, setBusy] = useState(false),
    [error, fail] = useState(""),
    [messages, set] = useState<Msg[]>([]),
    [cart, setCart] = useState(empty),
    [input, type] = useState(""),
    [draft, write] = useState(""),
    [order, setOrder] = useState<Reply["order"]>(),
    [tools, trace] = useState<string[]>([]);
  const [exploring, browse] = useState(false);
  function openExplore() {
    fail("");
    browse(true);
    window.scrollTo(0, 0);
  }
  const [picks, pick] = useState<Choice[]>([]);
  const [expanded, expand] = useState(false);
  const [pickError, setPickError] = useState(false);
  useEffect(() => {
    pick([]);
    expand(false);
    setPickError(false);
    if (!p || messages.length) return;
    let active = true;
    send("picks")
      .then(async (r) => {
        if (!r.ok) throw Error();
        const event = JSON.parse((await r.text()).trim().split("\n").at(-1)!);
        if (!event.result?.choices) throw Error();
        if (active)
          pick(
            event.result.choices.sort(
              (a: Choice, b: Choice) =>
                Number(photoIndex(b.dish.name) >= 0) -
                Number(photoIndex(a.dish.name) >= 0),
            ),
          );
      })
      .catch(() => {
        if (active) setPickError(true);
      });
    return () => {
      active = false;
    };
  }, [p, messages.length === 0]);
  const end = useRef<HTMLDivElement>(null);
  const last = messages.at(-1);
  function dialog(name: string) {
    fail("");
    show(name);
  }
  async function load() {
    const v = await (await send("profile")).json();
    if (v.profile) {
      setP(v.profile);
      setMode(v.mode);
      await run("cart");
      const saved = localStorage.getItem("lastOrder");
      if (saved) await run("track", saved);
    }
  }
  useEffect(() => {
    load().catch(() => fail("Connection unavailable."));
  }, []);
  useEffect(() => {
    if (messages.length || draft)
      end.current?.scrollIntoView({ block: "nearest" });
  }, [messages, draft]);
  const [connection, link] = useState("Connecting");
  const [retryStream, retry] = useState(0);
  const activeId = order && !finished(order.status) ? order.id : undefined;
  useEffect(() => {
    if (!activeId || !p) return;
    link("Connecting");
    const source = new EventSource(
      "/api/tracking?id=" + encodeURIComponent(activeId),
    );
    source.onmessage = (e) => {
      const next = JSON.parse(e.data);
      link("Live");
      setOrder((current) => acceptUpdate(current, next));
      if (finished(next.status)) source.close();
    };
    source.addEventListener("unavailable", () => {
      link("Unavailable");
      source.close();
    });
    source.onerror = () =>
      link(source.readyState === 2 ? "Offline" : "Reconnecting");
    return () => source.close();
  }, [activeId, p, retryStream]);
  async function account(action: string, data?: unknown) {
    setBusy(true);
    fail("");
    try {
      const r = await send(action, data);
      if (!r.ok) throw Error((await r.json()).error);
      set([]);
      browse(false);
      setOrder(undefined);
      setCart(empty);
      show("");
      if (action === "logout") {
        localStorage.removeItem("lastOrder");
        setP(undefined);
      } else await load();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const str = (k: string) => String(f.get(k) ?? "").trim();
    const profile = {
      city: str("city"),
      diet: str("diet"),
      address: str("address") || null,
      budget: str("budget") ? Number(str("budget")) : null,
      allergens: str("allergens")
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean),
      lat: str("lat") ? Number(str("lat")) : null,
      lng: str("lng") ? Number(str("lng")) : null,
    };
    account(
      modal,
      modal === "save"
        ? profile
        : {
            email: str("email"),
            password: f.get("password"),
            ...(modal === "signup" ? { profile } : {}),
          },
    );
  }
  async function run(action: string, data?: unknown, prompt?: string) {
    if (!p && action !== "cart" && action !== "track") {
      dialog("login");
      return;
    }
    fail("");
    setBusy(true);
    trace([]);
    write("");
    if (["review", "menu", "cancel"].includes(action)) browse(false);
    const log: string[] = [];
    try {
      const r = await send(action, data);
      if (!r.ok || !r.body) throw Error("Please sign in again.");
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        buffer += next.value;
        const lines = buffer.split("\n");
        buffer = lines.pop()!;
        for (const line of lines) {
          const e = JSON.parse(line);
          if (e.error) throw Error(e.error);
          if (e.tool) {
            log.push(e.tool);
            trace([...log]);
          }
          if (e.part) write((v) => v + e.part);
          if (e.result) {
            const result: Reply = e.result;
            if (result.cart) setCart(result.cart);
            if (result.order) {
              const updated = result.order;
              setOrder((current) =>
                current?.id === updated.id
                  ? acceptUpdate(current, updated)
                  : updated,
              );
            }
            if (result.kind === "placed") {
              localStorage.setItem("lastOrder", result.order!.id);
              setTimeout(
                () =>
                  document
                    .querySelector(".delivery")
                    ?.scrollIntoView({ block: "center" }),
                180,
              );
            }
            if (result.text)
              set((m) => [
                ...m.map(({ confirmationId, warning, ...rest }) => rest),
                { ...result, prompt, tools: log },
              ]);
          }
        }
      }
    } catch (e) {
      fail((e as Error).message);
    } finally {
      write("");
      trace([]);
      setBusy(false);
    }
  }
  async function startOver() {
    setBusy(true);
    try {
      if (!(await send("reset")).ok) throw Error();
      set([]);
      fail("");
      await run("cart");
    } catch {
      fail("Could not restart. Please retry.");
    } finally {
      setBusy(false);
    }
  }
  function ask(text: string) {
    if (!text.trim() || busy) return;
    type("");
    if (/^(start over|new search)[.!]?$/i.test(text.trim())) return startOver();
    if (
      /^(yes|haan|हाँ|हां)[.!।]?$/i.test(text.trim()) &&
      last?.kind === "review"
    ) {
      if (last.warning) return run("ack", {}, text);
      if (last.confirmationId)
        return run(
          "place",
          { confirmationId: last.confirmationId, confirmed: true },
          text,
        );
    }
    if (/^(no|nahi|nahin|नहीं)[.!।]?$/i.test(text.trim())) {
      set((m) => [
        ...m,
        {
          kind: "no",
          prompt: text,
          text: "Nothing placed. Your cart is unchanged.",
          tools: [],
        },
      ]);
      return;
    }
    run("chat", { text, context: last?.context }, text);
  }
  return (
    <>
      <header>
        <div className="nav">
          <b className="logo">
            <Leaf />
            Twiggy Genie
          </b>

          {p && (
            <>
              <button
                className="desk"
                onClick={() => {
                  browse(false);
                  set([]);
                  fail("");
                  window.scrollTo(0, 0);
                }}
              >
                Order
              </button>
              <button
                disabled={busy}
                className="exploreLink"
                onClick={openExplore}
              >
                Explore
              </button>
            </>
          )}
          <span className="location">
            <MapPin />
            {p?.city || "6 cities"}
          </span>
          {p ? (
            <>
              <button aria-label="Edit profile" onClick={() => dialog("save")}>
                <UserRound />
                {p.diet}
              </button>
              <button aria-label="Log out" onClick={() => account("logout")}>
                <LogOut />
              </button>
            </>
          ) : (
            <button onClick={() => dialog("login")}>Sign in</button>
          )}
          <a
            href="#cart"
            aria-label="View cart"
            onClick={(e) => {
              e.preventDefault();
              document.getElementById("cart")?.scrollIntoView();
            }}
          >
            <ShoppingBag /> {cart.items.length}
          </a>
        </div>
      </header>
      <main>
        <section className={messages.length ? "chat" : "home"}>
          <Group
            signed={!!p}
            send={send}
            canStart={!!cart.items.length}
            busy={busy}
            lock={setBusy}
            merged={(v) => {
              setCart(v);
              set([]);
              fail("");
              browse(false);
              document.getElementById("cart")?.scrollIntoView();
            }}
          />
          {order && p && (
            <Tracker
              key={order.id}
              order={order}
              connection={connection}
              busy={busy}
              refresh={() => {
                retry((i) => i + 1);
                run("track", order.id);
              }}
              cancel={() => run("cancel", order.id)}
            />
          )}

          {exploring && p ? (
            <Explore
              home={p.city}
              revision={cart.revision}
              Plate={Plate}
              close={() => {
                browse(false);
                fail("");
              }}
              add={(dishId) =>
                run("edit", { action: "add", dishId, quantity: 1 })
              }
              ask={(r) =>
                run("menu", { id: r.id }, "Show eligible dishes from " + r.name)
              }
              busy={busy}
              total={cart.total}
              error={error}
              review={() => run("review")}
            />
          ) : (
            <>
              {messages.length === 0 && (
                <div className="intro">
                  <h1>{p ? "Order in " + p.city : "What are you craving?"}</h1>
                  {!p && (
                    <div className="actions">
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={() => account("guest", guest)}
                      >
                        Try a demo <ArrowRight />
                      </button>
                      <button onClick={() => dialog("signup")}>
                        Create account
                      </button>
                    </div>
                  )}
                  {!p && (
                    <p className="hint">
                      Demo · Bengaluru · Vegetarian · No peanuts · ₹500
                    </p>
                  )}
                </div>
              )}
              {p && messages.length > 0 && (
                <div className="row">
                  <small>
                    {mode} · {p.city}
                  </small>
                  <button
                    disabled={busy}
                    style={{ marginLeft: "auto" }}
                    onClick={startOver}
                  >
                    New search
                  </button>
                </div>
              )}
              {messages.map((m, i) => (
                <article key={i}>
                  {m.prompt && <div className="mine">{m.prompt}</div>}
                  <details>
                    <summary>{m.tools.length} tool calls</summary>
                    {m.tools.join(" → ")}
                  </details>
                  <h3>{m.text}</h3>
                  {m.choices?.map(({ dish: d, edit }) => (
                    <div className="dish" key={d.id}>
                      <Plate name={d.name} />
                      <div>
                        <strong>{d.name}</strong>
                        <p>
                          {m.kind === "results" && m === last ? (
                            <button
                              className="menu"
                              disabled={busy}
                              onClick={() =>
                                run("menu", { id: d.restaurant_id, edit })
                              }
                            >
                              {d.restaurant.name} <ArrowRight aria-hidden />
                            </button>
                          ) : (
                            d.restaurant.name
                          )}{" "}
                          · {d.veg_type} · Spice {d.spice_level}/5
                        </p>
                        <small>
                          <Star />
                          {d.rating} <Clock3 />
                          {d.approximate ? "~" : ""}
                          {d.eta} min · Listed allergens:{" "}
                          {d.allergens.join(", ") || "none"}
                        </small>
                      </div>
                      <div className="cost">
                        ₹{d.price}{" "}
                        <button
                          disabled={busy || m !== last}
                          onClick={() => run("edit", edit, d.name)}
                        >
                          {edit.action === "replace"
                            ? "Swap"
                            : "Add " + (edit.quantity ?? 1)}
                        </button>
                      </div>
                    </div>
                  ))}
                  {m === last && m.kind === "review" && m.cart && (
                    <div className="review">
                      {m.cart.items.map((d) => (
                        <p key={d.id}>
                          {d.quantity} × {d.name} · ₹{d.subtotal}
                        </p>
                      ))}
                      <p>
                        {m.delivery?.address} {m.delivery?.city}
                      </p>
                      <h3>Total ₹{m.cart.total}</h3>
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={() => ask("yes")}
                      >
                        {m.warning
                          ? "Yes, acknowledge amount"
                          : "Yes, place order"}
                      </button>{" "}
                      <button disabled={busy} onClick={() => ask("no")}>
                        No
                      </button>
                    </div>
                  )}
                </article>
              ))}
              {busy && (
                <p role="status">
                  <LoaderCircle className="spin" />{" "}
                  {draft || tools.at(-1) || "Connecting…"}
                </p>
              )}
              <div ref={end} />
              {
                <form
                  className="composer"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (p) ask(input);
                    else dialog("login");
                  }}
                >
                  <Search aria-hidden />
                  <input
                    aria-label="Ask Genie"
                    maxLength={600}
                    value={input}
                    onChange={(e) => type(e.target.value)}
                    placeholder="Try spicy veg under ₹300"
                  />
                  <button
                    disabled={busy || !input.trim()}
                    aria-label="Send"
                    className="primary"
                  >
                    <Send />
                  </button>
                </form>
              }
              {p && <Voice fill={type} last={last} busy={busy} />}
              {!messages.length && (
                <>
                  <div className="quick">
                    {suggestions.map(([s, Icon]) => (
                      <button
                        key={s}
                        disabled={busy}
                        onClick={() => (p ? ask(s) : type(s))}
                      >
                        <Icon />
                        {s}
                      </button>
                    ))}
                  </div>
                  {p && (
                    <Usual
                      key={JSON.stringify(p)}
                      deliveredId={order?.status === "DELIVERED" ? order.id : undefined}
                      send={send}
                      busy={busy}
                      add={(dishId) =>
                        run("edit", { action: "add", dishId, quantity: 1 })
                      }
                    />
                  )}
                  <div id="picks" className="row">
                    <h2>{p ? "Picked for you" : "Bengaluru demo menu"}</h2>
                    {p && picks.length > 3 && (
                      <button
                        className="more"
                        onClick={() => expand(!expanded)}
                      >
                        {expanded ? "Show less" : "See all"} <ArrowRight />
                      </button>
                    )}
                  </div>
                  {pickError && (
                    <p>Couldn’t load picks. Try asking Genie above.</p>
                  )}
                  <div className="picks">
                    {(p ? picks : samples)
                      .slice(0, expanded ? 5 : 3)
                      .map(({ dish: d, edit }) => (
                        <div className="pick" key={d.id}>
                          <Plate name={d.name} />
                          <div className="info">
                            <small>{d.restaurant.name}</small>
                            <h3>{d.name}</h3>
                            <small>
                              {d.veg_type} · ~{d.eta} min · ★ {d.rating}
                            </small>
                            <small>
                              Allergens:{" "}
                              {d.allergens.join(", ") || "none listed"}
                            </small>
                            <div className="row">
                              <strong>₹{d.price}</strong>
                              <button
                                className="primary"
                                disabled={busy}
                                onClick={() =>
                                  p && edit
                                    ? run("edit", edit, d.name)
                                    : dialog("login")
                                }
                              >
                                Add <Plus />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                  </div>
                  {p && (
                    <button
                      className="wide"
                      disabled={busy}
                      onClick={openExplore}
                    >
                      Explore all restaurants <ArrowRight />
                    </button>
                  )}
                  {!p && (
                    <small className="note">
                      Sample dishes · Sign in or try the demo to check current
                      availability.
                    </small>
                  )}
                  {p && !!picks.length && (
                    <small className="note">
                      Illustrative images ·{" "}
                      <details>
                        <summary>1 tool call</summary>search_restaurants
                      </details>
                    </small>
                  )}
                </>
              )}
              {!modal && error && <p role="alert">{error}</p>}
            </>
          )}
        </section>
        {p && (
          <div className="cartbar">
            <button
              onClick={() => {
                const el = document.getElementById("cart");
                el?.focus();
                el?.scrollIntoView();
              }}
            >
              <ShoppingBag /> {cart.items.reduce((n, d) => n + d.quantity, 0)}{" "}
              {cart.items.length === 1 && cart.items[0].quantity === 1
                ? "item"
                : "items"}{" "}
              · ₹{cart.total}
            </button>
            <button
              className="primary"
              disabled={
                busy ||
                !cart.items.length ||
                !!cart.problems.length ||
                last?.kind === "review"
              }
              onClick={() => run("review")}
            >
              Review order <ArrowRight />
            </button>
          </div>
        )}
        <aside id="cart" tabIndex={-1}>
          <div className="panel">
            <h2>
              <ShoppingBag /> Your cart{" "}
              {p && <small className="live">● Live</small>}
            </h2>
            {cart.budget !== null && (
              <>
                <div className="row">
                  Budget{" "}
                  <b>
                    ₹{cart.total} / ₹{cart.budget}
                  </b>
                </div>
                <progress
                  aria-label="Budget used"
                  value={cart.total}
                  max={cart.budget || 1}
                />
                <p>
                  ₹{cart.remaining} left of ₹{cart.budget}
                </p>
              </>
            )}
            {!cart.items.length && (
              <div className="blank">
                <ShoppingBag />
                <h3>Your cart is empty</h3>
                <p>Choose a dish to start your order.</p>
              </div>
            )}
            {cart.items.map((d) => (
              <div className="line" key={d.id}>
                <Plate name={d.name} />
                <strong>{d.name}</strong>
                <p>{d.restaurant.name}</p>
                <div className="row">
                  <button
                    aria-label="Decrease quantity"
                    disabled={busy}
                    onClick={() =>
                      run(
                        "edit",
                        d.quantity === 1
                          ? { action: "remove", dishId: d.id }
                          : {
                              action: "set",
                              dishId: d.id,
                              quantity: d.quantity - 1,
                            },
                      )
                    }
                  >
                    <Minus />
                  </button>
                  {d.quantity}
                  <button
                    aria-label="Increase quantity"
                    disabled={busy}
                    onClick={() =>
                      run("edit", {
                        action: "set",
                        dishId: d.id,
                        quantity: d.quantity + 1,
                      })
                    }
                  >
                    <Plus />
                  </button>
                  <b>₹{d.price * d.quantity}</b>
                </div>
              </div>
            ))}
            <h3 className="row">
              Total <b>₹{cart.total}</b>
            </h3>
            {cart.problems.map((x) => (
              <p role="alert" key={x}>
                {x}
              </p>
            ))}
            <button
              className="primary wide"
              disabled={busy || !cart.items.length || !!cart.problems.length}
              onClick={() => run("review")}
            >
              Review order <ArrowRight />
            </button>
            {cart.items.length > 0 && (
              <button
                className="wide"
                disabled={busy}
                onClick={() => run("edit", { action: "clear" })}
              >
                Clear cart
              </button>
            )}
          </div>
          <p className="hint">
            <Leaf /> We check listed allergens. Kitchen cross-contact is
            unknown.
          </p>
        </aside>
      </main>
      {modal && (
        <div className="shade">
          <form
            className="panel dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Account"
            onKeyDown={(e) => {
              if (e.key === "Escape") dialog("");
              if (e.key === "Tab") {
                const fields = Array.from(
                  e.currentTarget.querySelectorAll<HTMLElement>(
                    "button:not(:disabled),input,select,summary",
                  ),
                ).filter((el) => el.offsetParent !== null);
                const first = fields[0],
                  last = fields.at(-1);
                if (e.shiftKey && document.activeElement === first) {
                  e.preventDefault();
                  last?.focus();
                } else if (!e.shiftKey && document.activeElement === last) {
                  e.preventDefault();
                  first?.focus();
                }
              }
            }}
            onSubmit={submit}
          >
            <button
              type="button"
              autoFocus
              aria-label="Close"
              style={{ float: "right" }}
              onClick={() => dialog("")}
            >
              <X />
            </button>
            <h2>
              {modal === "login"
                ? "Welcome back"
                : modal === "save"
                  ? "Your preferences"
                  : "Create account"}
            </h2>
            {modal !== "save" && (
              <>
                <label>
                  Email
                  <input type="email" name="email" required />
                </label>
                <label>
                  Password
                  <input
                    type="password"
                    name="password"
                    minLength={8}
                    required
                  />
                </label>
              </>
            )}
            {modal !== "login" && (
              <>
                <label>
                  City
                  <select name="city" defaultValue={p?.city}>
                    {[
                      "Bengaluru",
                      "Chennai",
                      "Delhi",
                      "Mumbai",
                      "Pune",
                      "Hyderabad",
                    ].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Diet
                  <select name="diet" defaultValue={p?.diet}>
                    {["veg", "jain", "eggetarian", "nonveg"].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Allergens, comma separated
                  <input
                    name="allergens"
                    defaultValue={p?.allergens.join(", ")}
                    placeholder="peanut, dairy"
                  />
                </label>
                <label>
                  Budget (₹)
                  <input
                    type="number"
                    min="0"
                    name="budget"
                    defaultValue={p?.budget ?? 500}
                  />
                </label>
                <label>
                  Delivery address
                  <input
                    name="address"
                    required
                    defaultValue={p?.address ?? ""}
                  />
                </label>
                <details>
                  <summary>Optional coordinates for ETA</summary>
                  {["lat", "lng"].map((k) => (
                    <label key={k}>
                      {k}
                      <input
                        type="number"
                        step="any"
                        name={k}
                        defaultValue={(k === "lat" ? p?.lat : p?.lng) ?? ""}
                      />
                    </label>
                  ))}
                </details>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <button disabled={busy} className="primary wide">
              {modal === "login" ? "Sign in" : "Save and continue"}
            </button>
          </form>
        </div>
      )}
    </>
  );
}
