/**
 * Helpers shared by the fixture recorders.
 */

/**
 * Replaces lone UTF-16 surrogates with U+FFFD.
 *
 * JavaScript strings can hold a lone surrogate when `slice` cuts a surrogate
 * pair; Rust strings cannot, and devproof-core's truncation returns U+FFFD in
 * that position. Recording the normalized value keeps the fixture valid JSON
 * and makes both implementations comparable. This is an explicit,
 * documented cross-runtime normalization, not a hidden mismatch.
 */
export function normalizeLoneSurrogates<T>(value: T): T {
  if (typeof value === "string") {
    return value.replace(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
      "\uFFFD",
    ) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeLoneSurrogates(item)) as T;
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, normalizeLoneSurrogates(entry)]),
    ) as T;
  }
  return value;
}
