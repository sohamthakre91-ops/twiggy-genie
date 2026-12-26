// The catalogue has seven labels. Preserve unknown exclusions so eligibility fails closed.
export const labels = [
  "peanut",
  "tree_nut",
  "dairy",
  "egg",
  "gluten",
  "soy",
  "shellfish",
];
export function canonical(value: string): string[] {
  const a = value
    .trim()
    .toLowerCase()
    .replace(/[ -]+/g, "_")
    .replace(/^(nut|peanut|tree_nut|egg|prawn|shrimp)s$/, "$1");
  if (a === "nut") return ["peanut", "tree_nut"];
  if (["milk", "lactose"].includes(a)) return ["dairy"];
  if (["prawn", "shrimp"].includes(a)) return ["shellfish"];
  return [a];
}
export function exclusions(values: string[]) {
  return [...new Set(values.flatMap(canonical))];
}
