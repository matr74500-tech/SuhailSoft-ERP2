import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const fixtures = vi.hoisted(() => ({
  products: [
    {
      id: "milk",
      name: "علبة حليب",
      code: "A1",
      barcode: "111",
      custom_barcode: "99001",
      price: 100,
      unit: "حبة",
    },
    {
      id: "milk2",
      name: "حليب كبير",
      code: "A2",
      barcode: "222",
      custom_barcode: null,
      price: 200,
      unit: "حبة",
    },
    {
      id: "rice",
      name: "أرز",
      code: "R1",
      barcode: "333",
      custom_barcode: null,
      price: 50,
      unit: "حبة",
    },
    {
      id: "empty",
      name: "سكر",
      code: "S1",
      barcode: "444",
      custom_barcode: null,
      price: 50,
      unit: "حبة",
    },
  ],
  errors: vi.fn(),
  save: vi.fn(),
  post: vi.fn(),
  sharePdf: vi.fn(),
}));

vi.mock("@/components/BarcodeScanner", () => ({
  BarcodeScanner: ({ onDetected }: { onDetected: (code: string) => void }) => (
    <div>
      <button onClick={() => onDetected("99001")}>مسح صنف بالكاميرا</button>
      <button onClick={() => onDetected("444")}>مسح صنف غير متوفر</button>
      <button onClick={() => onDetected("missing")}>مسح صنف مجهول</button>
    </div>
  ),
}));

vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/SalesWorkspace", () => ({
  SalesDocumentHeader: ({ actions }: { actions: ReactNode }) => <>{actions}</>,
  SalesTotals: ({ total, tax }: { total: number; tax: number }) => (
    <div aria-label="ملخص الفاتورة">
      الإجمالي: {total.toFixed(2)}؛ الضريبة: {tax.toFixed(2)}
    </div>
  ),
}));
vi.mock("@/hooks/use-inventory", () => ({
  useInventory: () => ({
    products: fixtures.products,
    qty: (id: string) => (id === "empty" ? 0 : 10),
  }),
}));
vi.mock("@/lib/use-auth", () => ({
  useAuth: () => ({ canAction: () => true, canField: () => true }),
}));
vi.mock("sonner", () => ({ toast: { error: fixtures.errors, success: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/sales-documents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/sales-documents")>()),
  saveSaleDraft: fixtures.save,
  postSaleDocument: fixtures.post,
}));
vi.mock("@/lib/invoice-pdf", () => ({ shareInvoicePdf: fixtures.sharePdf }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      const result = { data: table === "warehouses" ? [{ id: "w1", name: "الرئيسي" }] : [] };
      const query = { select: () => query, eq: () => query, order: () => Promise.resolve(result) };
      return query;
    },
  },
}));

import { QuickSalePage } from "@/routes/sales/quick";
import { saleTotalYer } from "@/lib/sales-documents";

async function openPage() {
  render(<QuickSalePage />);
  await waitFor(() => expect(screen.getByText("الرئيسي")).toBeInTheDocument());
  return screen.getByLabelText("البحث عن صنف") as HTMLInputElement;
}

describe("quick sale product search", () => {
  beforeEach(() => {
    fixtures.errors.mockClear();
    fixtures.save.mockReset().mockResolvedValue({ id: "invoice-1", number: "42" });
    fixtures.post.mockReset().mockResolvedValue("posted");
    fixtures.sharePdf.mockReset().mockResolvedValue("downloaded");
  });

  it("matches Arabic spelling and adds the only match with Enter", async () => {
    const search = await openPage();
    fireEvent.change(search, { target: { value: "علبه" } });
    expect(
      within(screen.getByLabelText("نتائج بحث الأصناف")).getByText("علبة حليب"),
    ).toBeInTheDocument();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(within(screen.getByLabelText("أصناف البيع")).getByText("علبة حليب")).toBeInTheDocument();
    expect(search.value).toBe("");
  });

  it("adds an exact custom barcode and clears the controlled search", async () => {
    const search = await openPage();
    fireEvent.change(search, { target: { value: "99001" } });
    expect(
      within(screen.getByLabelText("نتائج بحث الأصناف")).getByText("علبة حليب"),
    ).toBeInTheDocument();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(within(screen.getByLabelText("أصناف البيع")).getByText("علبة حليب")).toBeInTheDocument();
    expect(search.value).toBe("");
  });

  it("does not add an ambiguous result or clear the query", async () => {
    const search = await openPage();
    fireEvent.change(search, { target: { value: "حليب" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(fixtures.errors).toHaveBeenCalledWith("اختر صنفاً من النتائج");
    expect(
      within(screen.getByLabelText("أصناف البيع")).getByText("لا توجد أصناف في الفاتورة"),
    ).toBeInTheDocument();
    expect(search.value).toBe("حليب");
  });

  it("retains the query when stock prevents adding and preserves exact barcode scanning", async () => {
    const search = await openPage();
    fireEvent.change(search, { target: { value: "سكر" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(fixtures.errors).toHaveBeenCalledWith("غير متوفر في المخزن المحدد: سكر");
    expect(search.value).toBe("سكر");
    const barcode = screen.getByLabelText("الباركود") as HTMLInputElement;
    fireEvent.change(barcode, { target: { value: "444" } });
    fireEvent.keyDown(barcode, { key: "Enter" });
    expect(barcode.value).toBe("");
    fireEvent.change(barcode, { target: { value: "333" } });
    fireEvent.keyDown(barcode, { key: "Enter" });
    expect(within(screen.getByLabelText("أصناف البيع")).getByText("أرز")).toBeInTheDocument();
    expect(barcode.value).toBe("");
  });

  it("adds a camera scan by exact barcode and respects stock and unknown items", async () => {
    await openPage();
    fireEvent.click(screen.getByRole("button", { name: "مسح صنف بالكاميرا" }));
    expect(within(screen.getByLabelText("أصناف البيع")).getByText("علبة حليب")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "مسح صنف غير متوفر" }));
    expect(fixtures.errors).toHaveBeenCalledWith("غير متوفر في المخزن المحدد: سكر");
    fireEvent.click(screen.getByRole("button", { name: "مسح صنف مجهول" }));
    expect(fixtures.errors).toHaveBeenCalledWith("الصنف غير موجود");
  });

  it("finds an item by code in the product dialog and adds it with Enter", async () => {
    await openPage();
    fireEvent.click(screen.getAllByRole("button", { name: "اختيار صنف" })[0]!);
    const dialog = await screen.findByRole("dialog");
    const search = within(dialog).getByPlaceholderText("بحث...");
    fireEvent.change(search, { target: { value: "R1" } });
    expect(within(dialog).getByText("أرز")).toBeInTheDocument();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(within(screen.getByLabelText("أصناف البيع")).getByText("أرز")).toBeInTheDocument();
  });
});

describe("quick sale checkout", () => {
  beforeEach(() => {
    fixtures.errors.mockClear();
    fixtures.save.mockReset().mockResolvedValue({ id: "invoice-1", number: "42" });
    fixtures.post.mockReset().mockResolvedValue("posted");
    fixtures.sharePdf.mockReset().mockResolvedValue("downloaded");
  });

  it("defaults to no tax, posts without printing, then offers the invoice on WhatsApp", async () => {
    await openPage();
    expect(screen.getByRole("checkbox", { name: "إضافة ضريبة اختيارية" })).not.toBeChecked();
    expect(screen.queryByLabelText("نسبة الضريبة (%)")).not.toBeInTheDocument();
    fireEvent.click(
      within(screen.getByLabelText("نتائج بحث الأصناف")).getByRole("button", { name: /علبة حليب/ }),
    );
    expect(screen.getByLabelText("ملخص الفاتورة")).toHaveTextContent(
      "الإجمالي: 100.00؛ الضريبة: 0.00",
    );
    fireEvent.click(screen.getByRole("button", { name: "المبلغ كاملًا" }));
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    fireEvent.click(screen.getByRole("button", { name: "ترحيل الفاتورة بدون طباعة" }));
    const link = await screen.findByRole("link", { name: /مشاركة الفاتورة #42 عبر واتساب/ });
    expect(open).not.toHaveBeenCalled();
    expect(fixtures.post).toHaveBeenCalledWith("invoice-1");
    const input = fixtures.save.mock.calls[0]![0];
    expect(input.headerTaxYer).toBe(0);
    expect(saleTotalYer(input.lines, input.headerDiscountYer, input.headerTaxYer)).toBe(100);
    const url = new URL(link.getAttribute("href")!);
    expect(url.origin).toBe("https://wa.me");
    expect(url.searchParams.get("text")).toContain("علبة حليب × 1 = 100.00 ر.ي");
    expect(url.searchParams.get("text")).toContain("الإجمالي: 100.00 ر.ي");
    fireEvent.click(screen.getByRole("button", { name: "مشاركة أو تنزيل الفاتورة PDF" }));
    await waitFor(() =>
      expect(fixtures.sharePdf).toHaveBeenCalledWith(
        expect.objectContaining({
          number: "42",
          total: 100,
          items: [expect.objectContaining({ name: "علبة حليب", quantity: 1, total: 100 })],
        }),
      ),
    );
    open.mockRestore();
  });

  it("calculates optional tax once after discount, updates quantities and resets after posting", async () => {
    await openPage();
    fireEvent.click(
      within(screen.getByLabelText("نتائج بحث الأصناف")).getByRole("button", { name: /علبة حليب/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "زيادة كمية علبة حليب" }));
    fireEvent.change(screen.getByLabelText("خصم على الفاتورة"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "إضافة ضريبة اختيارية" }));
    fireEvent.change(screen.getByLabelText("نسبة الضريبة (%)"), { target: { value: "15" } });
    expect(screen.getByLabelText("ملخص الفاتورة")).toHaveTextContent(
      "الإجمالي: 207.00؛ الضريبة: 27.00",
    );
    fireEvent.click(screen.getByRole("button", { name: "المبلغ كاملًا" }));
    fireEvent.click(screen.getByRole("button", { name: "ترحيل الفاتورة بدون طباعة" }));
    await screen.findByRole("link", { name: /مشاركة الفاتورة #42/ });
    const input = fixtures.save.mock.calls[0]![0];
    expect(input.headerDiscountYer).toBe(20);
    expect(input.headerTaxYer).toBe(27);
    expect(input.lines[0].lineTaxYer).toBeUndefined();
    expect(saleTotalYer(input.lines, input.headerDiscountYer, input.headerTaxYer)).toBe(207);
    expect(screen.getByRole("checkbox", { name: "إضافة ضريبة اختيارية" })).not.toBeChecked();
  });

  it("shows a queued invoice without printing or offering it for sharing", async () => {
    fixtures.post.mockResolvedValue("queued");
    await openPage();
    fireEvent.click(
      within(screen.getByLabelText("نتائج بحث الأصناف")).getByRole("button", { name: /أرز/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "المبلغ كاملًا" }));
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    try {
      fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
      expect(await screen.findByRole("status")).toHaveTextContent("حُفظت الفاتورة رقم 42 للمزامنة");
      expect(open).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "مشاركة الفاتورة عبر واتساب" })).toBeDisabled();
    } finally {
      open.mockRestore();
    }
  });

  it("retains the cart and explains a failed offline draft", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    fixtures.save.mockRejectedValue(new TypeError("Failed to fetch"));
    try {
      await openPage();
      fireEvent.click(
        within(screen.getByLabelText("نتائج بحث الأصناف")).getByRole("button", { name: /أرز/ }),
      );
      fireEvent.click(screen.getByRole("button", { name: "المبلغ كاملًا" }));
      fireEvent.click(screen.getByRole("button", { name: "ترحيل الفاتورة بدون طباعة" }));
      await waitFor(() =>
        expect(fixtures.errors).toHaveBeenCalledWith(
          "تعذر إتمام الفاتورة دون اتصال. أعد الاتصال وتحقق من المسودات قبل المحاولة.",
        ),
      );
      expect(within(screen.getByLabelText("أصناف البيع")).getByText("أرز")).toBeInTheDocument();
      expect(fixtures.post).not.toHaveBeenCalled();
    } finally {
      online.mockRestore();
    }
  });

  it("restores an explicitly taxed held invoice without applying tax to a new one", async () => {
    await openPage();
    fireEvent.click(
      within(screen.getByLabelText("نتائج بحث الأصناف")).getByRole("button", { name: /علبة حليب/ }),
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "إضافة ضريبة اختيارية" }));
    fireEvent.change(screen.getByLabelText("نسبة الضريبة (%)"), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: "تعليق الفاتورة" }));
    expect(screen.getByRole("checkbox", { name: "إضافة ضريبة اختيارية" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "الفواتير المعلقة (1)" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "استرجاع" }));
    expect(screen.getByRole("checkbox", { name: "إضافة ضريبة اختيارية" })).toBeChecked();
    expect(screen.getByLabelText("ملخص الفاتورة")).toHaveTextContent(
      "الإجمالي: 115.00؛ الضريبة: 15.00",
    );
  });

  it("escapes product names in the printable receipt", async () => {
    const product = fixtures.products[0]!;
    const original = product.name;
    product.name = "حليب <script>alert(1)</script>";
    const write = vi.fn();
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue({ document: { write, close: vi.fn() } } as unknown as Window);
    try {
      await openPage();
      fireEvent.click(
        within(screen.getByLabelText("نتائج بحث الأصناف")).getByRole("button", {
          name: /alert\(1\)/,
        }),
      );
      fireEvent.click(screen.getByRole("button", { name: "المبلغ كاملًا" }));
      fireEvent.click(screen.getByRole("button", { name: "إتمام البيع وطباعة" }));
      await waitFor(() => expect(write).toHaveBeenCalled());
      const receipt = write.mock.calls[0]![0] as string;
      expect(receipt).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      expect(receipt).not.toContain("<script>alert(1)</script>");
    } finally {
      product.name = original;
      open.mockRestore();
    }
  });
});
