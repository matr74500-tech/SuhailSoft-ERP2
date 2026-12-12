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
  return removeDiacritics(normalizeDigits(input.normalize("NFKC")))
    .toLowerCase()
    .replace(ARABIC_HAMZAS_TO_ALIF, "ا")
    .replace(ARABIC_TA_TO_HEH, "ه")
    .replace(ARABIC_ALIF_TO_YEH, "ي")
    .replace(ARABIC_WAW_TO_YEH, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeDigits(input: string): string {
  return input.replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 0xf));
}

type SearchField = string | number | null | undefined;
type SearchIndex<T> = Array<{ item: T; fields: string[] }>;

function normalizeFields(fields: readonly SearchField[]): string[] {
  return fields.flatMap((field) =>
    field == null || field === "" ? [] : [normalizeArabic(String(field))],
  );
}

export function matchesSearch(fields: readonly SearchField[], query: string): boolean {
  const normalized = normalizeArabic(query);
  return !normalized || matchesIndexedFields(normalizeFields(fields), normalized);
}

/** Normalize fields once for lists that are searched repeatedly. */
export function indexSearchFields<T>(
  items: readonly T[],
  fields: (item: T) => readonly SearchField[],
): SearchIndex<T> {
  return items.map((item) => ({ item, fields: normalizeFields(fields(item)) }));
}

function containsTerms(fields: readonly string[], terms: readonly string[]): boolean {
  return terms.every((term) => fields.some((field) => field.includes(term)));
}

export function matchesIndexedFields(fields: readonly string[], normalizedQuery: string): boolean {
  return !normalizedQuery || containsTerms(fields, normalizedQuery.split(" "));
}

type MatchType = "exact" | "prefix" | "word-start" | "contains";

function scoreField(field: string, query: string): number {
  if (field === query) return 1000;
  if (field.startsWith(query)) return 800;
  if (!field.includes(query)) return 0;
  return field.includes(" " + query) ? 600 : 400;
}

/** Exact identifier, phrase match, then all words in any order. Ties keep the input order. */
export function rankSearchIndex<T>(
  index: SearchIndex<T>,
  query: string,
  exactIdentifier?: (item: T, literal: string) => boolean,
): T[] {
  const normalized = normalizeArabic(query);
  if (!normalized) return index.map(({ item }) => item);
  const terms = normalized.split(" ");
  const literal = query.trim();
  const matches: Array<{ item: T; score: number }> = [];
  for (const { item, fields } of index) {
    let score = exactIdentifier?.(item, literal) ? 1200 : 0;
    if (!score) {
      for (const field of fields) score = Math.max(score, scoreField(field, normalized));
    }
    if (score || (terms.length > 1 && containsTerms(fields, terms))) {
      matches.push({ item, score });
    }
  }
  return matches.sort((a, b) => b.score - a.score).map(({ item }) => item);
}

export function searchRows<T>(
  items: readonly T[],
  query: string,
  fields: (item: T) => readonly SearchField[],
): T[] {
  if (!query.trim()) return Array.from(items);
  return rankSearchIndex(indexSearchFields(items, fields), query);
}

type SearchableProduct = {
  name?: string | null;
  code?: string | null;
  barcode?: string | null;
  custom_barcode?: string | null;
  model_no?: string | null;
  description?: string | null;
};

const PRODUCT_FIELDS = ["name", "code", "barcode", "custom_barcode", "model_no"] as const;

export const productSearchFields = (product: SearchableProduct) =>
  PRODUCT_FIELDS.map((field) => product[field]);

export const exactProductIdentifier = (product: SearchableProduct, literal: string) =>
  [product.code, product.barcode, product.custom_barcode].some((id) => id === literal);

export function searchProductRows<T extends SearchableProduct>(
  items: readonly T[],
  query: string,
): T[] {
  if (!query.trim()) return Array.from(items);
  return rankSearchIndex(
    indexSearchFields(items, productSearchFields),
    query,
    exactProductIdentifier,
  );
}

function phoneDigits(phone: string | null | undefined): string | undefined {
  return phone ? normalizeDigits(phone).replace(/[^0-9]/g, "") : undefined;
}

export function searchPeople<
  T extends {
    name?: string | null;
    phone?: string | null;
    secondary_phone?: string | null;
    secondaryPhone?: string | null;
    code?: SearchField;
    email?: string | null;
    address?: string | null;
  },
>(items: readonly T[], query: string): T[] {
  const literal = normalizeDigits(query);
  const search = /^[+() .\d-]+$/.test(literal) ? phoneDigits(literal) || query : query;
  return searchRows(items, search, (person) => [
    person.name,
    person.code,
    person.email,
    person.address,
    person.phone,
    person.secondary_phone ?? person.secondaryPhone,
    phoneDigits(person.phone),
    phoneDigits(person.secondary_phone ?? person.secondaryPhone),
  ]);
}

export interface ProductSearchResult<T = unknown> {
  product: T;
  matchType: MatchType;
  matchedField: (typeof PRODUCT_FIELDS)[number];
}

export function searchProducts<
  T extends SearchableProduct & {
    warehouse_id?: string | null;
    attributes?: Record<string, unknown>;
  },
>(
  products: T[],
  query: string,
  options?: { limit?: number; warehouseId?: string; minStock?: number },
): ProductSearchResult<T>[] {
  const normalized = normalizeArabic(query);
  if (!normalized) return [];

  const eligible = products.filter((product) => {
    if (options?.warehouseId && product.warehouse_id !== options.warehouseId) return false;
    const stock = Number(product.attributes?.["stock"]) || 0;
    return !options?.minStock || stock >= options.minStock;
  });
  const literal = query.trim();
  return searchProductRows(eligible, query)
    .slice(0, options?.limit ?? 50)
    .map((product) => {
      let matchedField: ProductSearchResult["matchedField"] = "name";
      let bestScore = 0;
      for (const field of PRODUCT_FIELDS) {
        const value = product[field];
        if (!value) continue;
        const score =
          field !== "name" && field !== "model_no" && value === literal
            ? 1200
            : scoreField(normalizeArabic(value), normalized);
        if (score > bestScore) {
          matchedField = field;
          bestScore = score;
        }
      }
      const matchType =
        bestScore >= 1000
          ? "exact"
          : bestScore >= 800
            ? "prefix"
            : bestScore >= 600
              ? "word-start"
              : "contains";
      return { product, matchType, matchedField };
    });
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
