// Only constant operation labels and durations may cross this boundary.
export function timer(
  operation: "db.connect" | "db.query" | "mcp.server" | "mcp.client",
  tool?: string,
) {
  const start = performance.now();
  return () => {
    if (process.env.TWIGGY_TIMINGS !== "1") return;
    const safeTool =
      /^(search_restaurants|get_menu|add_to_cart|view_cart|preview_order|place_order|track_order|cancel_order)$/.test(
        tool ?? "",
      )
        ? tool
        : undefined;
    console.info(
      JSON.stringify({
        operation,
        tool: safeTool,
        ms: Math.round((performance.now() - start) * 100) / 100,
      }),
    );
  };
}
