import { useEffect, useState, type ComponentType } from "react";
import { ArrowLeft, ArrowRight, Search, Star } from "lucide-react";
type Dish = {
  id: string;
  name: string;
  price: number;
  rating: number;
  eta: number | null;
  approximate: boolean;
  blocked: string | null;
  prep_minutes: number;
  spice_level: number;
  allergens: string[];
  veg_type: string;
  jain_friendly: boolean;
};
type Restaurant = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  is_open: boolean;
  open_hours: string;
  price_band: number;
  dishes: Dish[];
};
type Catalogue = {
  cities: string[];
  city: string;
  local: boolean;
  restaurants: Restaurant[];
};
const photos: Record<string, string> = {
  "South Indian": "dosa",
  Chinese: "noodles",
  Biryani: "biryani",
  "Street Food": "pani puri",
  Healthy: "salad",
  Desserts: "gulab jamun",
  "North Indian": "thali",
};
export default function Explore({
  home,
  revision,
  Plate,
  close,
  add,
  ask,
  busy,
  total,
  error,
  review,
}: {
  home: string;
  revision: string;
  Plate: ComponentType<{ name: string }>;
  close: () => void;
  add: (id: string) => void;
  ask: (r: Restaurant) => void;
  busy: boolean;
  total: number;
  error: string;
  review: () => void;
}) {
  const [city, setCity] = useState(home),
    [data, setData] = useState<Catalogue>(),
    [failed, setFailed] = useState(false),
    [retry, refresh] = useState(0);
  const [selected, select] = useState(""),
    [limit, more] = useState(6),
    [term, search] = useState(""),
    [cuisine, cook] = useState(""),
    [diet, food] = useState(""),
    [rating, stars] = useState(""),
    [budget, price] = useState(""),
    [eta, time] = useState(""),
    [sort, order] = useState("rating"),
    [only, eligible] = useState(false),
    [menuQuery, find] = useState("");
  const [loaded, mark] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    fetch("/api/genie", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "browse", data: { city } }),
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const next = await r.json();
        if (!controller.signal.aborted) {
          setData(next);
          mark(revision);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [city, revision, retry]);
  function reset() {
    search("");
    cook("");
    food("");
    stars("");
    price("");
    time("");
    order("rating");
    eligible(false);
    more(6);
  }
  const back = (
    <button
      disabled={busy}
      onClick={() => {
        if (selected) {
          select("");
          find("");
        } else close();
        window.scrollTo(0, 0);
      }}
    >
      <ArrowLeft />
      {selected ? "All restaurants" : "Back to Genie"}
    </button>
  );
  if (failed)
    return (
      <div>
        {back}
        <p role="alert">
          Couldn’t load restaurants. Check the API deployment or sign in again.
        </p>
        <button onClick={() => refresh(retry + 1)}>Retry</button>
      </div>
    );
  if (!data || data.city.toLowerCase() !== city.toLowerCase())
    return (
      <div>
        {back}
        <p role="status">Loading menus in {city}…</p>
      </div>
    );
  const active = data.restaurants.find((r) => r.id === selected);
  const q = term.trim().toLowerCase();
  const results = data.restaurants
    .flatMap((r) => {
      if ((cuisine && r.cuisine !== cuisine) || r.rating < Number(rating))
        return [];
      const matches = r.dishes.filter(
        (d) =>
          [r.name, r.cuisine, d.name].some((n) =>
            n.toLowerCase().includes(q),
          ) &&
          (!diet ||
            (d.veg_type === "veg" && (diet !== "jain" || d.jain_friendly))) &&
          (!budget || d.price <= Number(budget)) &&
          (!eta || (d.eta !== null && d.eta <= Number(eta))) &&
          (!only || !d.blocked),
      );
      if (!matches.length) return [];
      const fastest = Math.min(...matches.map((d) => d.eta ?? Infinity));
      return [
        {
          r,
          fastest,
          min: Math.min(...matches.map((d) => d.price)),
          count: matches.length,
        },
      ];
    })
    .sort(
      (a, b) =>
        (sort === "price"
          ? a.min - b.min
          : sort === "eta"
            ? a.fastest - b.fastest
            : b.r.rating - a.r.rating) || a.r.name.localeCompare(b.r.name),
    );
  const list =
    active?.dishes.filter((d) =>
      d.name.toLowerCase().includes(menuQuery.trim().toLowerCase()),
    ) ?? [];
  return (
    <div className="explore">
      <div className="row">
        {back}
        <b>{data.city}</b>
      </div>
      {!data.local && (
        <p className="notice">
          Browsing only. Delivery is set to {home}. Change your profile to order
          here.
        </p>
      )}
      {active ? (
        <>
          <h1>{active.name}</h1>
          <p>
            {active.cuisine} · ★ {active.rating} ·{" "}
            {active.is_open ? "Open" : "Closed"} · {active.open_hours}
          </p>
          <div className="row">
            <input
              aria-label="Search menu"
              placeholder="Search this menu"
              value={menuQuery}
              onChange={(e) => find(e.target.value)}
            />
            {data.local && active.is_open && (
              <button disabled={busy} onClick={() => ask(active)}>
                Ask Genie for eligible dishes <ArrowRight />
              </button>
            )}
          </div>
          <p>
            {list.length} of {active.dishes.length} dishes · Check listed
            allergens. Kitchen cross-contact is unknown.
          </p>
          <div className="feedback" aria-live="polite">
            {error ? (
              <p role="alert">{error}</p>
            ) : busy || loaded !== revision ? (
              "Updating…"
            ) : total > 0 ? (
              "Cart updated · ₹" + total
            ) : (
              ""
            )}
            {total > 0 && (
              <button className="primary" disabled={busy} onClick={review}>
                Review cart
              </button>
            )}
          </div>
          {list.map((d) => (
            <div key={d.id} className="entry">
              <Plate name={d.name} />
              <div>
                <strong>{d.name}</strong>
                <small>
                  {d.veg_type}
                  {d.jain_friendly ? " · Jain-friendly" : ""} · Spice{" "}
                  {d.spice_level}/5 · ★ {d.rating}
                </small>
                <small>
                  Prep {d.prep_minutes} min{" "}
                  {d.eta !== null &&
                    " · ETA " + (d.approximate ? "~" : "") + d.eta + " min"}
                </small>
                <small>
                  Allergens: {d.allergens.join(", ") || "none listed"}
                </small>
              </div>
              <div className="buy">
                <strong>₹{d.price}</strong>
                {d.blocked ? (
                  <small>{d.blocked}</small>
                ) : (
                  <button
                    className="primary"
                    disabled={busy || loaded !== revision}
                    onClick={() => add(d.id)}
                  >
                    Add +
                  </button>
                )}
              </div>
            </div>
          ))}
        </>
      ) : (
        <>
          <h1>Explore restaurants</h1>
          <div className="filters">
            <label className="lookup">
              <Search />
              <input
                aria-label="Search restaurants or dishes"
                placeholder="Restaurant, cuisine or dish"
                value={term}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            <select
              aria-label="Browse city"
              value={data.city}
              onChange={(e) => {
                setCity(e.target.value);
                reset();
              }}
            >
              {data.cities.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <select
              aria-label="Cuisine"
              value={cuisine}
              onChange={(e) => cook(e.target.value)}
            >
              <option value="">All cuisines</option>
              {[...new Set(data.restaurants.map((r) => r.cuisine))]
                .sort()
                .map((c) => (
                  <option key={c}>{c}</option>
                ))}
            </select>
            <select
              aria-label="Diet"
              value={diet}
              onChange={(e) => food(e.target.value)}
            >
              <option value="">All diets</option>
              <option value="veg">Vegetarian</option>
              <option value="jain">Jain</option>
            </select>
            <select
              aria-label="Restaurant rating"
              value={rating}
              onChange={(e) => stars(e.target.value)}
            >
              <option value="">Any rating</option>
              <option value="4">★ 4+</option>
              <option value="4.5">★ 4.5+</option>
            </select>
            <input
              type="number"
              min="0"
              placeholder="Max ₹ / dish"
              aria-label="Max price"
              value={budget}
              onChange={(e) => price(e.target.value)}
            />
            <input
              disabled={!data.local}
              type="number"
              min="1"
              placeholder="ETA ≤ min"
              aria-label="Max ETA"
              value={eta}
              onChange={(e) => time(e.target.value)}
            />
            <select
              aria-label="Sort"
              value={sort}
              onChange={(e) => order(e.target.value)}
            >
              <option value="rating">Top rated</option>
              <option value="price">Lowest price</option>
              {data.local && <option value="eta">Fastest ETA</option>}
            </select>
          </div>
          <div className="row">
            {data.local && (
              <label>
                <input
                  type="checkbox"
                  checked={only}
                  onChange={(e) => eligible(e.target.checked)}
                />{" "}
                Can add now
              </label>
            )}
            <button onClick={reset}>Reset</button>
            <b>{results.length} restaurants</b>
          </div>
          <p className="hint">
            Prices and estimated times show the lowest matching values. Images
            illustrate cuisines.
          </p>
          {!results.length && <p>No matches. Try clearing a filter.</p>}
          <div className="places">
            {results.slice(0, limit).map(({ r, fastest, min, count }) => (
              <button
                key={r.id}
                className="place"
                onClick={() => {
                  select(r.id);
                  window.scrollTo(0, 0);
                }}
              >
                <Plate name={photos[r.cuisine] || r.dishes[0].name} />
                <div>
                  <small className={r.is_open ? "open" : "closed"}>
                    {r.is_open ? "Open" : "Closed"} · <Star />
                    {r.rating}
                  </small>
                  <strong>{r.name}</strong>
                  <small>
                    {r.cuisine} · {"₹".repeat(r.price_band)}
                  </small>
                  <small>
                    From ₹{min}{" "}
                    {Number.isFinite(fastest) && " · ~" + fastest + " min"}
                  </small>
                  <small>
                    {count} dishes <ArrowRight />
                  </small>
                </div>
              </button>
            ))}
          </div>
          {limit < results.length && (
            <button className="wide" onClick={() => more(limit + 6)}>
              Load more ({results.length - limit} left)
            </button>
          )}
        </>
      )}
    </div>
  );
}
