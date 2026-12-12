const PAGE_SIZE = 500;
const MAX_INVOICES = 5_000;

/** Verify that a bounded report includes all matching invoices, even below the API page cap. */
export async function readInvoicePages<T extends { id: string }>(
  fetchPage: (
    from: number,
    to: number,
  ) => PromiseLike<{
    data: T[] | null;
    count: number | null;
    error: { message: string } | null;
  }>,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let total: number | null = null;
  do {
    const { data, count, error } = await fetchPage(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    total ??= count;
    if (total === null) throw new Error("تعذر التحقق من اكتمال التقرير. أعد المحاولة.");
    if (total > MAX_INVOICES)
      throw new Error("أكثر من ٥٬٠٠٠ فاتورة مطابقة. اختر فترة أقصر أو أضف فلترًا.");
    if (!data || rows.length + data.length > total || (!data.length && rows.length < total))
      throw new Error("تعذر تحميل التقرير كاملاً. أعد المحاولة.");
    for (const row of data) {
      if (seen.has(row.id)) throw new Error("تغيّرت نتائج التقرير أثناء التحميل. أعد المحاولة.");
      seen.add(row.id);
      rows.push(row);
    }
  } while (rows.length < total);
  return rows;
}
