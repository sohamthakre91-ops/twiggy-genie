import { useState, useRef, useEffect } from "react";
import { Mic, Volume2, Users } from "lucide-react";
import type { Cart, Reply } from "../lib/agent";

type Speech = {
  lang: string;
  start(): void;
  abort(): void;
  onresult: (event: {
    results: ArrayLike<ArrayLike<{ transcript: string }>>;
  }) => void;
  onerror: () => void;
  onend: () => void;
};
export function Voice({
  fill,
  last,
  busy,
}: {
  fill: (s: string) => void;
  last?: Reply;
  busy: boolean;
}) {
  const [lang, language] = useState("en-IN"),
    [note, notify] = useState(""),
    [active, listening] = useState(false);
  const current = useRef<Speech | null>(null);
  useEffect(
    () => () => {
      current.current?.abort();
      window.speechSynthesis?.cancel();
    },
    [],
  );
  function record() {
    if (current.current) {
      current.current.abort();
      return;
    }
    const w = window as Window & {
      SpeechRecognition?: new () => Speech;
      webkitSpeechRecognition?: new () => Speech;
    };
    const Engine = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Engine)
      return notify("Voice unavailable here. Try Chrome or type instead.");
    const mic = new Engine();
    current.current = mic;
    mic.lang = lang;
    mic.onresult = (e) => {
      const words = e.results[0][0].transcript;
      if (words.length > 600) return notify("Too long. Try a shorter request.");
      fill(words);
      notify("Check the words before sending.");
    };
    mic.onerror = () =>
      notify("Couldn’t hear you. Check mic permissions or type.");
    mic.onend = () => {
      listening(false);
      current.current = null;
    };
    try {
      window.speechSynthesis?.cancel();
      notify("");
      listening(true);
      mic.start();
    } catch {
      mic.onend();
      mic.onerror();
    }
  }
  function speak() {
    if (!window.speechSynthesis || !last)
      return notify("Read aloud unavailable.");
    speechSynthesis.cancel();
    notify("");
    const sentence = new SpeechSynthesisUtterance(
      [
        last.text,
        ...(last.choices ?? []).map(
          ({ dish: d }) => d.name + ", " + d.price + " rupees",
        ),
        ...(last.cart?.items ?? []).map((d) => d.quantity + " " + d.name),
        last.cart ? "Total " + last.cart.total + " rupees" : "",
      ].join(". "),
    );
    sentence.lang = lang;
    sentence.onerror = () => notify("Check your device voice settings.");
    speechSynthesis.speak(sentence);
  }
  return (
    <div className="extras">
      <select
        aria-label="Speech language"
        value={lang}
        disabled={active}
        onChange={(e) => language(e.target.value)}
      >
        <option value="en-IN">English IN</option>
        <option value="hi-IN">हिन्दी IN</option>
      </select>
      <button disabled={busy} onClick={record}>
        <Mic />
        {active ? "Stop listening" : "Speak"}
      </button>
      {last && (
        <button disabled={active} onClick={speak}>
          <Volume2 />
          Read aloud
        </button>
      )}
      <small role="status">
        {note ||
          (active
            ? "Listening…"
            : "Try “teekha veg 300 ke andar”. Your browser may process audio online.")}
      </small>
    </div>
  );
}

type Send = (action: string, data?: unknown) => Promise<Response>;
type Food = { id: string; name: string; price: number; allergens: string[] };
export function Usual({
  deliveredId,
  send,
  add,
  busy,
}: {
  deliveredId?: string;
  send: Send;
  add: (id: string) => void;
  busy: boolean;
}) {
  const [list, show] = useState<
    (Food & { times: number; restaurant: string })[]
  >([]);
  useEffect(() => {
    let live = true;
    send("memory")
      .then((r) => (r.ok ? r.json() : null))
      .then((v) => {
        if (live && v) show(v.usual);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [send, deliveredId]);
  return list.length ? (
    <div className="party">
      <b>Your usual · from delivered orders</b>
      {list.map((d) => (
        <button disabled={busy} key={d.id} onClick={() => add(d.id)}>
          + {d.name} · ₹{d.price} · {d.restaurant} · ordered {d.times}× · listed
          allergens {d.allergens.join(", ") || "none"}
        </button>
      ))}
    </div>
  ) : null;
}

type Room = {
  host: boolean;
  restaurant: string;
  invite: string;
  revision: number;
  expires: string;
  menu: Food[];
  items: {
    name: string;
    id: string;
    quantity: number;
    mine: boolean;
    price: number;
  }[];
  total: number;
};
export function Group({
  send,
  signed,
  canStart,
  busy,
  merged,
  lock,
}: {
  send: Send;
  signed: boolean;
  canStart: boolean;
  busy: boolean;
  merged: (cart: Cart) => void;
  lock: (value: boolean) => void;
}) {
  const [key, save] = useState(""),
    [room, set] = useState<Room>(),
    [note, info] = useState(""),
    [waiting, wait] = useState(false);
  function link(k: string) {
    save(k);
    history.replaceState(
      history.state,
      "",
      location.pathname + location.search + (k ? "#group=" + k : ""),
    );
  }
  useEffect(() => {
    function read() {
      save(location.hash.match(/^#group=([a-f0-9]{64})$/)?.[1] || "");
    }
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  useEffect(() => {
    let live = true;
    set(undefined);
    info("");
    if (signed && key)
      send("group", { op: "view", invite: key })
        .then((r) => r.json())
        .then((v) => {
          if (live) v.error ? info(v.error) : set(v);
        })
        .catch(() => {
          if (live) info("Could not load basket.");
        });
    return () => {
      live = false;
    };
  }, [signed, key, send]);
  async function act(op: string, extra: object = {}) {
    wait(true);
    info("");
    if (op === "merge") lock(true);
    try {
      const r = await send("group", {
        op,
        ...(key ? { invite: key } : {}),
        ...extra,
      });
      const v = await r.json();
      if (!r.ok) return info(v.error || "Please refresh.");
      if (v.closed) {
        link("");
        set(undefined);
        if (v.cart) merged(v.cart);
      } else {
        set(v);
        if (!key) link(v.invite);
      }
    } catch {
      info("Connection lost. Refresh before retrying.");
    } finally {
      wait(false);
      if (op === "merge") lock(false);
    }
  }
  if (!signed)
    return key ? <p>Group invite · sign in or try a demo to join.</p> : null;
  if (!key)
    return canStart ? (
      <button
        className="startParty"
        disabled={waiting || busy}
        onClick={() => act("create")}
      >
        <Users />
        {note || "Start group order"}
      </button>
    ) : null;
  const url = location.origin + location.pathname + "#group=" + key;
  return (
    <fieldset className="party" disabled={busy || waiting}>
      <legend>Group order · shared basket</legend>
      {room && (
        <>
          <b>
            {room.restaurant} · closes{" "}
            {new Date(room.expires).toLocaleTimeString()}
          </b>
          <small>
            Anyone signed in with this link can see shared items. Only the host
            can move them to checkout. Each person’s picks are checked
            separately. Don’t share dishes if allergies differ.
          </small>
          {room.host && (
            <>
              <input
                readOnly
                aria-label="Invite link"
                value={url}
                onFocus={(e) => e.target.select()}
              />
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(url);
                    info("Copied!");
                  } catch {
                    info("Select the link and copy it manually.");
                  }
                }}
              >
                Copy invite
              </button>
            </>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              act("change", {
                dishId: new FormData(e.currentTarget).get("dish"),
                delta: 1,
              });
            }}
          >
            <select aria-label="Group dish" name="dish">
              {room.menu.map((d) => (
                <option value={d.id} key={d.id}>
                  {d.name} · ₹{d.price} · allergens{" "}
                  {d.allergens.join(", ") || "none listed"}
                </option>
              ))}
            </select>
            <button disabled={!room.menu.length}>Add to group</button>
          </form>
          {room.items.map((d, i) => (
            <div key={i}>
              {d.quantity} × {d.name} · ₹{d.price * d.quantity}{" "}
              {d.mine && (
                <button
                  onClick={() => act("change", { dishId: d.id, delta: -1 })}
                >
                  − Remove one of mine
                </button>
              )}
            </div>
          ))}
          <strong>Extra total ₹{room.total}</strong>
          {room.host && (
            <button
              disabled={!room.items.length}
              className="primary"
              onClick={() => act("merge", { revision: room.revision })}
            >
              Move to my cart & close
            </button>
          )}
        </>
      )}
      <button onClick={() => act("view")}>Refresh basket</button>
      {room?.host ? (
        <button onClick={() => act("close")}>Discard group</button>
      ) : (
        <button onClick={() => link("")}>Hide invite</button>
      )}
      <small role="status">{note}</small>
    </fieldset>
  );
}
