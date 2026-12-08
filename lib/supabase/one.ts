/**
 * A PostgREST embed such as `tournaments(...)` or `player:profiles(...)` is
 * typed as an array unless the client can prove the relationship is one-to-one,
 * but a many-to-one foreign key returns a single object (or null) at runtime.
 * `one()` accepts either shape and returns the single row, so the code says
 * what it means instead of casting.
 */
export function one<T>(value: T | T[] | null | undefined): T | null {
  if (value == null) return null
  return Array.isArray(value) ? (value[0] ?? null) : value
}
