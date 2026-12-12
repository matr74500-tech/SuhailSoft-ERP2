import { expect, it, vi } from "vitest";
import { readInvoicePages } from "./report-invoice-pages";

it("retrieves every invoice even when the response is capped below the requested page size", async () => {
  const invoices = Array.from({ length: 1205 }, (_, index) => ({ id: String(index) }));
  const fetchPage = vi.fn(async (from: number) => ({
    data: invoices.slice(from, from + 300),
    count: from === 0 ? invoices.length : null,
    error: null,
  }));
  expect(await readInvoicePages(fetchPage)).toEqual(invoices);
  expect(fetchPage.mock.calls.map(([from]) => from)).toEqual([0, 300, 600, 900, 1200]);
});

it("rejects an incomplete report when the server stops sending rows", async () => {
  const fetchPage = async (from: number) =>
    from === 0
      ? { data: [{ id: "a" }], count: 2, error: null }
      : { data: [], count: null, error: null };
  await expect(readInvoicePages(fetchPage)).rejects.toThrow("تعذر تحميل التقرير كاملاً");
});

it("asks for a narrower filter before fetching thousands of additional rows", async () => {
  const fetchPage = vi.fn(async () => ({ data: [], count: 5001, error: null }));
  await expect(readInvoicePages(fetchPage)).rejects.toThrow("اختر فترة أقصر");
  expect(fetchPage).toHaveBeenCalledOnce();
});
