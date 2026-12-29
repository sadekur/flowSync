// All dark enough for white text.
const COLORS = ["#b4472f", "#8a5a00", "#3f6f2a", "#0f6f6a", "#2456c7", "#6b45b5", "#a13a77", "#4f5b6b"];

function colorFor(id: string): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return COLORS[hash % COLORS.length]!;
}

/**
 * A person's initial on their own colour, which is the same on every page.
 * Decoration only: always show the name next to it.
 */
export function Avatar({ id, name, size = "sm" }: { id: string; name: string; size?: "sm" | "md" }) {
  return (
    <span
      aria-hidden
      style={{ backgroundColor: colorFor(id) }}
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${
        size === "sm" ? "size-5 text-[11px]" : "size-8 text-sm"
      }`}
    >
      {[...name.trim()][0]?.toUpperCase() ?? "?"}
    </span>
  );
}
