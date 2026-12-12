const ARABIC_DIACRITIC_CODES = new Set([
  0x064b, 0x064c, 0x064d, 0x064e, 0x064f, 0x0650, 0x0651, 0x0652, 0x0640, 0x0670, 0x0654, 0x0655,
]);

const ARABIC_HAMZAS_TO_ALIF = /[\u0623\u0625\u0622\u0671]/g;
const ARABIC_TA_TO_HEH = /\u0629/g;
const ARABIC_ALIF_TO_YEH = /\u0649/g;
const ARABIC_WAW_TO_YEH = /[\u0624\u0626]/g;

function removeDiacritics(input: string): string {
  return [...input]
    .filter((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      return !ARABIC_DIACRITIC_CODES.has(cp);
    })
    .join("");
}

/** Normalizes Arabic text so searches ignore letter-form differences and diacritics. */
export function normalizeArabic(input: string): string {
  return removeDiacritics(input)
    .toLowerCase()
    .replace(ARABIC_HAMZAS_TO_ALIF, "ا")
    .replace(ARABIC_TA_TO_HEH, "ه")
    .replace(ARABIC_ALIF_TO_YEH, "ي")
    .replace(ARABIC_WAW_TO_YEH, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

export function matchesSearch(haystack: (string | null | undefined)[], query: string): boolean {
  const q = normalizeArabic(query);
  if (!q) return true;
  return haystack.some((h) => h && normalizeArabic(h).includes(q));
}

/** Normalize product fields once and reuse them across successive searches. */
export function indexSearchFields<T>(
  items: readonly T[],
  fields: (item: T) => readonly (string | null | undefined)[],
): Array<{ item: T; fields: string[] }> {
  return items.map((item) => ({
    item,
    fields: fields(item)
      .filter((field): field is string => Boolean(field))
      .map(normalizeArabic),
  }));
}

export function matchesIndexedFields(fields: readonly string[], normalizedQuery: string): boolean {
  return !normalizedQuery || fields.some((field) => field.includes(normalizedQuery));
}

export type SearchScore = {
  score: number;
  matchType: "exact" | "prefix" | "word-start" | "contains";
  matchedField: "name" | "code" | "barcode" | "custom_barcode";
};

function getMatchScore(haystack: string, query: string): SearchScore | null {
  const normHaystack = normalizeArabic(haystack);
  const normQuery = normalizeArabic(query);
  if (!normQuery || !normHaystack) return null;

  // Exact match
  if (normHaystack === normQuery) {
    return { score: 1000, matchType: "exact", matchedField: "name" };
  }

  // Starts with query (prefix)
  if (normHaystack.startsWith(normQuery)) {
    return { score: 800, matchType: "prefix", matchedField: "name" };
  }

  // Word starts with query
  const words = normHaystack.split(/\s+/);
  if (words.some((w) => w.startsWith(normQuery))) {
    return { score: 600, matchType: "word-start", matchedField: "name" };
  }

  // Contains query
  if (normHaystack.includes(normQuery)) {
    return { score: 400, matchType: "contains", matchedField: "name" };
  }

  return null;
}

/** Smart product search with ranked results */
export interface ProductSearchResult<T = unknown> {
  product: T;
  score: number;
  matchType: "exact" | "prefix" | "word-start" | "contains";
  matchedField: "name" | "code" | "barcode" | "custom_barcode";
  highlightedName: string;
}

export function searchProducts<
  T extends {
    name?: string;
    code?: string | null;
    barcode?: string | null;
    custom_barcode?: string | null;
    warehouse_id?: string | null;
    attributes?: Record<string, unknown>;
  },
>(
  products: T[],
  query: string,
  options?: { limit?: number; warehouseId?: string; minStock?: number },
): ProductSearchResult<T>[] {
  if (!query.trim()) return [];

  const q = normalizeArabic(query.trim());
  const results: ProductSearchResult<T>[] = [];

  for (const product of products) {
    // Check warehouse stock if specified
    if (options?.warehouseId && product.warehouse_id !== options.warehouseId) continue;
    const stock = (product.attributes?.["stock"] as number) || 0;
    if (options?.minStock && stock < options.minStock) continue;

    let bestScore: SearchScore | null = null;
    let matchedField: "name" | "code" | "barcode" | "custom_barcode" = "name";

    // Check name
    const nameScore = getMatchScore(product.name ?? "", q);
    if (nameScore) {
      bestScore = nameScore;
      matchedField = "name";
    }

    // Check code
    if (product.code) {
      const codeScore = getMatchScore(product.code, q);
      if (codeScore && (!bestScore || codeScore.score > bestScore.score)) {
        bestScore = codeScore;
        matchedField = "code";
      }
    }

    // Check barcode
    if (product.barcode) {
      const barcodeScore = getMatchScore(product.barcode, q);
      if (barcodeScore && (!bestScore || barcodeScore.score > bestScore.score)) {
        bestScore = barcodeScore;
        matchedField = "barcode";
      }
    }

    // Check custom_barcode
    if (product.custom_barcode) {
      const cbScore = getMatchScore(product.custom_barcode, q);
      if (cbScore && (!bestScore || cbScore.score > bestScore.score)) {
        bestScore = cbScore;
        matchedField = "custom_barcode";
      }
    }

    if (bestScore) {
      // Create highlighted name
      const highlightedName = highlightMatch(product.name ?? "", q);

      results.push({
        product,
        score: bestScore.score,
        matchType: bestScore.matchType,
        matchedField,
        highlightedName,
      });
    }
  }

  // Sort by score descending, then by name
  results.sort(
    (a, b) => b.score - a.score || (a.product.name ?? "").localeCompare(b.product.name ?? ""),
  );

  return results.slice(0, options?.limit ?? 50);
}

function highlightMatch(text: string, query: string): string {
  const normQuery = normalizeArabic(query);
  if (!normQuery) return text;

  // Find the match position in original text (preserving Arabic)
  const normText = normalizeArabic(text);
  const idx = normText.indexOf(normQuery);
  if (idx === -1) return text;

  // Map back to original text (approximate)
  // For simplicity, we'll just wrap the matching part
  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + query.length);
  const after = text.slice(idx + query.length);

  return `${before}<mark class="bg-yellow-200 px-0.5 rounded">${match}</mark>${after}`;
}

export const usernameToEmail = (u: string) =>
  `${u
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "")}@users.suhailsoft.app`;

export const loginIdentifierToEmail = (value: string) => {
  const identifier = value.trim();
  return identifier.includes("@") ? identifier.toLowerCase() : usernameToEmail(identifier);
};

export function formatNumber(num: number): string {
  return num.toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Formats a number as currency string with Arabic formatting */
export function formatCurrency(num: number): string {
  return num.toLocaleString("ar-EG", {
    style: "currency",
    currency: "YER",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
