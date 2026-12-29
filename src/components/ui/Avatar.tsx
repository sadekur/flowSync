/** Any hue; dark enough that white text stays readable on all of them. */
function colorFor(id: string): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `hsl(${hash % 360} 55% 30%)`;
}

/**
 * A person's initial on a colour picked from their id, so it's the same on
 * every page. Two people can get similar colours: always show the name too.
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
