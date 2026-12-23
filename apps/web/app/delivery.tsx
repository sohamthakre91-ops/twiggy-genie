import { useState, useEffect } from "react";
import { Bike, House, Store, CheckCircle2 } from "lucide-react";
import { steps, secondsLeft, finished, type Delivery } from "../lib/tracking";
const captions = [
  "Order placed",
  "Restaurant accepted",
  "Preparing your meal",
  "Out for delivery",
  "Delivered",
];
export function Tracker({
  order,
  connection,
  busy,
  refresh,
  cancel,
}: {
  order: Delivery;
  connection: string;
  busy: boolean;
  refresh: () => void;
  cancel: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  const done = finished(order.status);
  useEffect(() => {
    if (done) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [done]);
  const step = steps.indexOf(order.status);
  const left = secondsLeft(order, now);
  const percent =
    step === 4
      ? 100
      : step === 3 && left !== null
        ? Math.min(97, 60 + (60 - Math.min(left, 60)) * 0.63)
        : Math.max(0, step) * 20;
  return (
    <div className="delivery" data-status={order.status}>
      <div className="row">
        <small>SIMULATED DELIVERY</small>
        <b>₹{order.total}</b>
      </div>
      <h2 aria-live="polite">
        {step < 0 ? "Order cancelled" : captions[step]}
      </h2>
      {!done && (
        <small>
          {connection} ·{" "}
          {left === null
            ? "Checking time…"
            : left === 0
              ? "Checking delivery…"
              : "Demo ETA " +
                Math.floor(left / 60) +
                ":" +
                String(left % 60).padStart(2, "0")}
        </small>
      )}
      {step >= 0 && (
        <>
          <div className="journey" aria-hidden>
            <Store />
            <div>
              <i style={{ width: percent + "%" }} />
              <span style={{ left: percent + "%" }}>
                {done ? <CheckCircle2 /> : <Bike />}
              </span>
            </div>
            <House />
          </div>
          <ol>
            {["Placed", "Accepted", "Preparing", "On the way", "Delivered"].map(
              (s, i) => (
                <li
                  key={s}
                  className={step >= i ? "reached" : ""}
                  aria-current={step === i ? "step" : undefined}
                >
                  {s}
                </li>
              ),
            )}
          </ol>
        </>
      )}
      <div className="row">
        <small>Order #{order.id.slice(0, 8)}</small>
        {!done && (
          <>
            <button disabled={busy} onClick={refresh}>
              Refresh
            </button>
            {step < 2 && (
              <button disabled={busy} onClick={cancel}>
                Cancel order
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
