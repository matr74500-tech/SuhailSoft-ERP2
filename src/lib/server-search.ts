import { normalizeDigits } from "./arabic";

/** Build literal, case-insensitive PostgREST filters. Column names come only from callers. */
export function serverSearchFilters(
  query: string,
  columns: readonly string[],
  numberColumn?: string,
): string[] {
  const terms = [...new Set(query.trim().split(/\s+/).filter(Boolean))];
  return terms.map((term) => {
    const regex = Array.from(term, (char) => {
      const digit = normalizeDigits(char);
      if (/^[0-9]$/.test(digit)) {
        const value = Number(digit);
        return `[${digit}${String.fromCharCode(0x660 + value, 0x6f0 + value)}]`;
      }
      return /[.*+?^${}()|[\]\\]/.test(char) ? "\\" + char : char;
    }).join("");
    const pattern = '"' + regex.replace(/["\\]/g, "\\$&") + '"';
    const options = columns.map((column) => `${column}.imatch.${pattern}`);
    const digits = normalizeDigits(term).replace(/^0+(?=\d)/, "");
    // "number" is a numeric DB column; substring matching on it fails in PostgREST.
    if (numberColumn && /^\d{1,19}$/.test(digits) && BigInt(digits) <= 9223372036854775807n) {
      options.push(`${numberColumn}.eq.${digits}`);
    }
    return options.join(",");
  });
}
