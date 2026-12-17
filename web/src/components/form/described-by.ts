/**
 * The value of `aria-describedby` for the ids of `parts` that are given, in
 * their order, or undefined when none is.
 */
export function describedBy(...parts: (string | undefined)[]) {
  const ids = parts.filter((part) => part !== undefined);
  return ids.length === 0 ? undefined : ids.join(" ");
}
