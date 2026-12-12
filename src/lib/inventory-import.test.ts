import { expect, it, vi } from "vitest";
import { writeInventoryImport } from "./inventory-import";

it("imports a 661-item workbook in batches while reporting confirmed progress", async () => {
  const insert = vi.fn(async () => ({ error: null }));
  const update = vi.fn(async () => ({ error: null, count: 1 }));
  const onProgress = vi.fn();
  const rows = Array.from({ length: 661 }, (_, i) => ({ rowNumber: i + 2, values: i }));
  const result = await writeInventoryImport(rows, { insert, update, onProgress });
  expect(insert).toHaveBeenCalledTimes(27);
  expect(update).not.toHaveBeenCalled();
  expect(result).toEqual({ added: 661, updated: 0, total: 661 });
  expect(onProgress).toHaveBeenNthCalledWith(2, { added: 25, updated: 0, total: 661 });
});

it("stops a hung update, aborts the request and reports only confirmed rows", async () => {
  const rows = [
    { rowNumber: 2, values: 1 },
    { rowNumber: 3, values: 2, productId: "existing" },
    { rowNumber: 4, values: 3 },
  ];
  const insert = vi.fn(async () => ({ error: null }));
  let signal: AbortSignal | undefined;
  const update = vi.fn((_id: string, _value: number, requestSignal: AbortSignal) => {
    signal = requestSignal;
    return new Promise<never>(() => {});
  });
  await expect(
    writeInventoryImport(rows, { insert, update, onProgress: () => {} }, 10),
  ).rejects.toThrow("صف Excel 3. تم تأكيد إضافة 1 وتحديث 0");
  expect(signal?.aborted).toBe(true);
  expect(insert).toHaveBeenCalledTimes(1);
});

it("reports a rejected batch instead of continuing or counting it as saved", async () => {
  const insert = vi.fn(async () => ({ error: { message: "duplicate barcode" } }));
  const update = vi.fn(async () => ({ error: null }));
  const onProgress = vi.fn();
  await expect(
    writeInventoryImport(
      [
        { rowNumber: 2, values: 1 },
        { rowNumber: 3, values: 2 },
        { rowNumber: 4, values: 3, productId: "existing" },
      ],
      { insert, update, onProgress },
    ),
  ).rejects.toThrow("صف Excel 2–3. تم تأكيد إضافة 0 وتحديث 0");
  expect(update).not.toHaveBeenCalled();
  expect(onProgress).toHaveBeenCalledTimes(1);
});
