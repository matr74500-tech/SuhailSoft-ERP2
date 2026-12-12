import { webcrypto } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("crypto", webcrypto);
afterAll(() => vi.unstubAllGlobals());

const api = vi.hoisted(() => ({
  writes: [] as Array<{ table: string; rows: unknown[]; options: unknown }>,
  failTable: "",
  productRanges: [] as number[],
  reads: [] as Array<{ table: string; order: string[] }>,
  allowlistError: false,
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => ({
      upsert: async (rows: unknown[], options: unknown) => {
        api.writes.push({ table, rows, options });
        return { error: api.failTable === table ? { message: "write failed" } : null };
      },
      select: () => {
        const order: string[] = [];
        const query = {
          eq: async () => ({ data: [], error: api.allowlistError ? { message: "denied" } : null }),
          order: (column: string) => {
            order.push(column);
            return query;
          },
          range: async () => {
            api.reads.push({ table, order });
            return { data: [], error: null };
          },
        };
        return query;
      },
    }),
    rpc: () => ({
      order: () => ({
        range: async (from: number) => {
          api.productRanges.push(from);
          return {
            data: from === 0 ? Array.from({ length: 1000 }, (_, id) => ({ id })) : [{ id: 1000 }],
            error: null,
          };
        },
      }),
    }),
  },
}));

import { collect, executeRestore, fetchAllowedTables, readBackupFile } from "@/routes/backup";

const file = (contents: string) => ({ text: async () => contents }) as File;
beforeEach(() => {
  api.writes.length = 0;
  api.failTable = "";
  api.productRanges.length = 0;
  api.reads.length = 0;
  api.allowlistError = false;
});

describe("backup and restore", () => {
  it("collects all permission-filtered products across pages", async () => {
    const backup = await collect(new Set(["products"]));
    expect(api.productRanges).toEqual([0, 1000]);
    expect(backup.tables["products"]).toHaveLength(1001);
    expect(backup.row_counts["products"]).toBe(1001);
  });

  it("uses only allowed supported tables and orders composite keys for pagination", async () => {
    const backup = await collect(new Set(["stock", "currencies", "unknown"]));
    expect(Object.keys(backup.tables)).toEqual(["currencies", "stock"]);
    expect(backup.table_count).toBe(2);
    expect(api.reads).toEqual([
      { table: "currencies", order: ["code"] },
      { table: "stock", order: ["product_id", "warehouse_id"] },
    ]);
    await expect(collect(new Set())).rejects.toThrow("لا توجد جداول");
  });

  it("fails closed when the server allowlist cannot be read", async () => {
    api.allowlistError = true;
    await expect(fetchAllowedTables()).rejects.toThrow("تعذر تحميل قائمة الجداول");
    api.allowlistError = false;
    expect(await fetchAllowedTables()).toEqual(new Set());
  });

  it("checks new backups for corruption despite JSON key reordering and accepts legacy files", async () => {
    const backup = await collect(new Set(["products"]));
    const reordered = {
      tables: backup.tables,
      row_counts: backup.row_counts,
      table_count: backup.table_count,
      created_at: backup.created_at,
      version: backup.version,
      app: backup.app,
      integrity: backup.integrity,
    };
    expect(await readBackupFile(file(JSON.stringify(reordered)))).toEqual(reordered);
    reordered.tables["products"]![0] = { id: "changed" };
    expect(await readBackupFile(file(JSON.stringify(reordered)))).toContain(
      "فشل التحقق من سلامة النسخة",
    );
    expect(
      await readBackupFile(file(JSON.stringify({ app: "suhailsoft", version: 2, tables: {} }))),
    ).toEqual({ app: "suhailsoft", version: 2, tables: {} });
  });

  it("rejects malformed, foreign and future files before restore", async () => {
    expect(await readBackupFile(file("{"))).toContain("JSON");
    expect(await readBackupFile(file(JSON.stringify({ app: "other", tables: {} })))).toContain(
      "أخرى",
    );
    expect(await readBackupFile(file(JSON.stringify({ version: 99, tables: {} })))).toContain(
      "أحدث",
    );
    expect(
      await readBackupFile(file(JSON.stringify({ tables: { products: [{ id: "ok" }, null] } }))),
    ).toContain("سجل غير صالح");
  });

  it("restores parent rows first, preserves existing rows and skips unallowed tables", async () => {
    const result = await executeRestore(
      {
        tables: {
          sales_items: [{ id: "line" }],
          sales_invoices: [{ id: "invoice" }],
          products: [{ id: "product" }],
          secret: [{ id: "x" }],
        },
      },
      new Set(["sales_items", "sales_invoices", "products"]),
    );
    expect(result.ok).toBe(true);
    expect(api.writes.map((write) => write.table)).toEqual([
      "sales_invoices",
      "products",
      "sales_items",
    ]);
    expect(api.writes[0]?.options).toEqual({ onConflict: "id", ignoreDuplicates: true });
    expect(result.message).toContain("جدول غير مسموح");
  });

  it("does not report success when no rows can be restored", async () => {
    const result = await executeRestore({ tables: { products: [{ id: "p" }] } }, new Set());
    expect(result.ok).toBe(false);
    expect(api.writes).toHaveLength(0);
  });

  it("reports partial processing when a later table fails", async () => {
    api.failTable = "sales_items";
    const result = await executeRestore(
      { tables: { sales_invoices: [{ id: "invoice" }], sales_items: [{ id: "line" }] } },
      new Set(["sales_invoices", "sales_items"]),
    );
    expect(result.ok).toBe(false);
    expect(result.message).toContain("قد تكون الاستعادة جزئية");
    expect(api.writes).toHaveLength(2);
  });

  it("uses the actual primary keys for tables without an id column", async () => {
    const keys = {
      currencies: "code",
      employee_permissions: "user_id",
      stock: "product_id,warehouse_id",
      stock_minimums: "product_id,warehouse_id",
      product_suppliers: "product_id,supplier_id",
      daily_cash_closings: "business_date,currency_code",
    };
    const tables = Object.fromEntries(Object.keys(keys).map((name) => [name, [{}]]));
    const result = await executeRestore({ tables }, new Set(Object.keys(keys)));
    expect(result.ok).toBe(true);
    for (const write of api.writes) {
      expect(write.options).toEqual({
        onConflict: keys[write.table as keyof typeof keys],
        ignoreDuplicates: true,
      });
    }
  });
});
