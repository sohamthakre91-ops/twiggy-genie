import { NextRequest } from "next/server";
import { z } from "zod";
import { connect, UserError } from "../../../lib/agent";
import { finished, type Delivery } from "../../../lib/tracking";

export const maxDuration = 60;
export async function GET(req: NextRequest) {
  const token = req.cookies.get("twiggy")?.value;
  if (!token) return new Response(null, { status: 401 });
  const id = z.uuid().safeParse(req.nextUrl.searchParams.get("id"));
  if (!id.success) return new Response(null, { status: 400 });
  const deadline = Date.now() + 44000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wake: (() => void) | undefined;
  let stopped = false;
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    wake?.();
  };
  req.signal.addEventListener("abort", stop, { once: true });
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    cancel: stop,
    async start(controller) {
      let session: Awaited<ReturnType<typeof connect>> | undefined;
      const write = (s: string) => {
        if (!stopped) controller.enqueue(encoder.encode(s + "\n\n"));
      };
      try {
        write("retry: 2000");
        session = await connect(token, () => {});
        let previous = "";
        while (!stopped && Date.now() < deadline) {
          const order = await session.call<Delivery>("track_order", {
            orderId: id.data,
          });
          if (stopped) break;
          if (order.status !== previous) {
            write("data: " + JSON.stringify(order));
            previous = order.status;
          } else write(": heartbeat");
          if (finished(order.status)) break;
          // Reconnect before the hosting time limit. Wake close to the next simulator tick.
          const due = order.next_transition_at
            ? Date.parse(order.next_transition_at) - Date.now() + 150
            : 12000;
          const ms = Math.min(
            deadline - Date.now(),
            12000,
            Math.max(1000, due),
          );
          if (ms <= 0) break;
          await new Promise<void>((resolve) => {
            wake = resolve;
            timer = setTimeout(resolve, ms);
          });
        }
      } catch (e) {
        if (e instanceof UserError) write("event: unavailable\ndata: {}");
      } finally {
        req.signal.removeEventListener("abort", stop);
        if (!stopped) controller.close();
        stop();
        await session?.close().catch(() => {});
      }
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
