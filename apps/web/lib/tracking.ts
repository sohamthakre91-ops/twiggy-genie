export const steps = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];
export type Delivery = {
  id: string;
  status: string;
  total: number;
  next_transition_at?: string | null;
};
export function finished(status: string) {
  return status === "CANCELLED" || status === "DELIVERED";
}
export function acceptUpdate(current: Delivery | undefined, next: Delivery) {
  if (!current || current.id !== next.id || finished(current.status))
    return current;
  if (
    next.status === "CANCELLED" ||
    steps.indexOf(next.status) >= steps.indexOf(current.status)
  )
    return next;
  return current;
}
export function secondsLeft(order: Delivery, now: number) {
  const index = steps.indexOf(order.status);
  if (index < 0 || finished(order.status) || !order.next_transition_at)
    return null;
  const next = Date.parse(order.next_transition_at);
  if (!Number.isFinite(next)) return null;
  return Math.max(
    0,
    Math.ceil((next - now) / 1000) + (steps.length - index - 2) * 60,
  );
}
