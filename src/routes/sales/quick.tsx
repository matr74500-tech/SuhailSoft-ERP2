import { useState, useEffect, useRef, useCallback, useMemo, useEffectEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  Search,
  ShoppingCart,
  Plus,
  Minus,
  Trash2,
  Printer,
  CheckCircle2,
  AlertTriangle,
  UserPlus,
  Contact,
  CreditCard,
  Wallet,
  RotateCcw,
  Save,
  Barcode,
  X,
  Zap,
  Calculator,
  User,
  Tag,
  Package,
  ArrowLeftRight,
  Receipt,
  MoreHorizontal,
  Keyboard,
  Zap as ZapIcon,
  Smartphone,
  Moon,
  Sun,
} from "lucide-react";
import { toast } from "sonner";
import { SalesDocumentHeader, SalesTotals } from "@/components/SalesWorkspace";
import { BarcodeScanner } from "@/components/BarcodeScanner";
import { AppShell } from "@/components/AppShell";
import { useInventory, type Product } from "@/hooks/use-inventory";
import { useAuth } from "@/lib/use-auth";
import { findByCode, PRICE_TIERS, type PriceKey } from "@/lib/inventory-utils";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { postSaleDocument, saveSaleDraft } from "@/lib/sales-documents";
import { buildWhatsAppUrl } from "@/lib/share";
import { shareInvoicePdf, type InvoicePdfData } from "@/lib/invoice-pdf";
import { enqueueRpc } from "@/lib/offline/rpc-queue";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableFooter,
} from "@/components/ui/table";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  formatCurrency,
  formatNumber,
  indexSearchFields,
  matchesIndexedFields,
  normalizeArabic,
} from "@/lib/arabic";

export const Route = createFileRoute("/sales/quick")({
  head: () => ({
    meta: [
      { title: "بيع سريع | نظام المخزون الذكي" },
      { name: "description", content: "شاشة واحدة للبيع السريع - كاشير، باركود، دفع، طباعة" },

      { property: "og:title", content: "بيع سريع | نظام المخزون الذكي" },
      {
        property: "og:description",
        content: "شاشة واحدة للبيع السريع - كاشير، باركود، دفع، طباعة",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: QuickSalePage,
});

type Customer = Tables<"customers">;
type CartItem = {
  id: string;
  product: Product;
  qty: number;
  price: number;
  tier: PriceKey;
  warehouseId: string;
  unitName: string;
  lineDiscountPct: number;
  lineDiscountYER: number;
  note: string;
};

const PAYMENT_METHODS = [
  { id: "cash", name: "نقدي", icon: Wallet, color: "bg-success", text: "text-success" },
  { id: "card", name: "بطاقة", icon: CreditCard, color: "bg-primary", text: "text-primary" },
  { id: "wallet", name: "محفظة", icon: Smartphone, color: "bg-info", text: "text-info" },
  {
    id: "credit",
    name: "آجل",
    icon: RotateCcw,
    color: "bg-warning",
    text: "text-warning-foreground",
  },
] as const;

function escapeReceiptText(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!,
  );
}

export function QuickSalePage() {
  const { canAction, canField } = useAuth();
  const { products: inventoryProducts, qty, settings } = useInventory();
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [warehouses, setWarehouses] = useState<{ id: string; name: string }[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [customerQuery, setCustomerQuery] = useState("");
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [selectedWarehouse, setSelectedWarehouse] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "card" | "wallet" | "credit">("cash");
  const [receivedAmount, setReceivedAmount] = useState(0);
  const [isPosting, setIsPosting] = useState(false);
  const [showCustomerDialog, setShowCustomerDialog] = useState(false);
  const [showProductDialog, setShowProductDialog] = useState(false);
  const [showCalculator, setShowCalculator] = useState(false);
  const [calculatorValue, setCalculatorValue] = useState("");
  const [discountMode, setDiscountMode] = useState<"percent" | "amount">("percent");
  const [invoiceDiscountPct, setInvoiceDiscountPct] = useState(0);
  const [invoiceDiscountYER, setInvoiceDiscountYER] = useState(0);
  const [taxEnabled, setTaxEnabled] = useState(false);
  const [taxRate, setTaxRate] = useState(0);
  const [notes, setNotes] = useState("");
  const [referenceNo, setReferenceNo] = useState("");
  const [lastInvoice, setLastInvoice] = useState<{
    number: string;
    text: string;
    pdf: InvoicePdfData;
  } | null>(null);
  const [sharingPdf, setSharingPdf] = useState(false);
  const [heldCarts, setHeldCarts] = useState<
    {
      id: string;
      cart: CartItem[];
      customer: Customer | null;
      total: number;
      createdAt: string;
      taxEnabled: boolean;
      taxRate: number;
      discountMode: "percent" | "amount";
      invoiceDiscountPct: number;
      invoiceDiscountYER: number;
      notes: string;
      referenceNo: string;
    }[]
  >([]);
  const [showHoldDialog, setShowHoldDialog] = useState(false);
  const [highContrast, setHighContrast] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");

  const searchInputRef = useRef<HTMLInputElement>(null);
  const barcodeInputRef = useRef<HTMLInputElement>(null);
  const receivedInputRef = useRef<HTMLInputElement>(null);
  const postingRef = useRef(false);
  const [pendingInvoice, setPendingInvoice] = useState<string | null>(null);

  useEffect(() => {
    setProducts(inventoryProducts);
  }, [inventoryProducts]);

  const productSearchIndex = useMemo(
    () =>
      indexSearchFields(products, (product) => [
        product.name,
        product.code,
        product.barcode,
        product.custom_barcode,
      ]),
    [products],
  );
  const matchingProducts = useMemo(() => {
    const query = normalizeArabic(searchQuery);
    return productSearchIndex
      .filter(({ fields }) => matchesIndexedFields(fields, query))
      .map(({ item }) => item);
  }, [productSearchIndex, searchQuery]);

  useEffect(() => {
    Promise.all([
      supabase.from("customers").select("*").eq("active", true).order("name"),
      supabase.from("warehouses").select("id,name").order("name"),
    ]).then(([c, w]) => {
      setCustomers(c.data ?? []);
      setWarehouses(w.data ?? []);
      if (w.data?.[0]) setSelectedWarehouse(w.data[0].id);
    });
  }, []);

  const postSaleEvent = useEffectEvent(postSale);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "Escape") {
        setShowCustomerDialog(false);
        setShowProductDialog(false);
        setShowCalculator(false);
        setShowHoldDialog(false);
      }
      if (e.key === "F1" || (e.ctrlKey && e.key === "k")) {
        e.preventDefault();
        setShowCustomerDialog(true);
      }
      if (e.key === "F2") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
      if (e.key === "F3") {
        e.preventDefault();
        receivedInputRef.current?.focus();
      }
      if (e.key === "F4") {
        e.preventDefault();
        setShowHoldDialog(true);
      }
      if (e.key === "F5" || (e.ctrlKey && e.key === "Enter")) {
        e.preventDefault();
        if (cart.length > 0) postSaleEvent();
      }
      if (e.key === "*") {
        e.preventDefault();
        barcodeInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cart.length, postSaleEvent]);

  const totals = useMemo(() => {
    let subtotal = 0;
    let discount = 0;

    for (const item of cart) {
      const lineTotal = item.price * item.qty;
      const lineDiscount = item.lineDiscountYER;
      subtotal += lineTotal;
      discount += lineDiscount;
    }

    const beforeInvoiceDiscount = Math.max(0, subtotal - discount);
    const invoiceDiscount = Math.min(
      beforeInvoiceDiscount,
      discountMode === "percent"
        ? Math.round(((beforeInvoiceDiscount * invoiceDiscountPct) / 100) * 100) / 100
        : invoiceDiscountYER,
    );
    const afterInvoiceDiscount = beforeInvoiceDiscount - invoiceDiscount;
    const tax = taxEnabled ? Math.round(afterInvoiceDiscount * (taxRate / 100) * 100) / 100 : 0;

    return {
      subtotal,
      discount,
      invoiceDiscount,
      afterInvoiceDiscount,
      tax,
      total: afterInvoiceDiscount + tax,
    };
  }, [cart, discountMode, invoiceDiscountPct, invoiceDiscountYER, taxEnabled, taxRate]);

  const change = receivedAmount - totals.total;

  function addToCart(product: Product, quantity = 1, priceOverride?: number) {
    if (!selectedWarehouse) {
      toast.error("اختر مستودع أولاً");
      return false;
    }
    const stock = qty(product.id, selectedWarehouse);
    if (stock <= 0) {
      toast.error(`غير متوفر في المخزن المحدد: ${product.name}`);
      return false;
    }
    const tier: PriceKey = "price";
    const price = priceOverride ?? product.price;
    const existingIndex = cart.findIndex(
      (i) => i.product.id === product.id && i.price === price && i.tier === tier,
    );
    const existing = cart[existingIndex];
    if (existing) {
      const newQty = existing.qty + quantity;
      if (newQty > stock) {
        toast.error("الكمية تتجاوز المخزون");
        return false;
      }
      setCart((c) =>
        c.map((item, idx) => (idx === existingIndex ? { ...item, qty: newQty } : item)),
      );
    } else {
      setCart((c) => [
        ...c,
        {
          id: crypto.randomUUID(),
          product,
          qty: quantity,
          price,
          tier,
          warehouseId: selectedWarehouse,
          unitName: product.unit,
          lineDiscountPct: 0,
          lineDiscountYER: 0,
          note: "",
        },
      ]);
    }
    toast.success(`${product.name} × ${quantity}`);
    return true;
  }

  function updateLine(id: string, patch: Partial<CartItem>) {
    setCart((c) =>
      c.map((item) => {
        if (item.id !== id) return item;
        const updated = { ...item, ...patch };
        if (
          patch.qty !== undefined ||
          patch.price !== undefined ||
          patch.lineDiscountPct !== undefined
        ) {
          const lineTotal = updated.price * updated.qty;
          const discountPct = updated.lineDiscountPct ?? 0;
          const discountYER = Math.round(((lineTotal * discountPct) / 100) * 100) / 100;
          return { ...updated, lineDiscountYER: discountYER };
        }
        return updated;
      }),
    );
  }

  function updateQty(id: string, delta: number) {
    setCart((c) =>
      c.map((item) => {
        if (item.id !== id) return item;
        const newQty = Math.max(1, item.qty + delta);
        const stock = qty(item.product.id, item.warehouseId);
        if (newQty > stock) {
          toast.error("يتجاوز المخزون");
          return item;
        }
        return { ...item, qty: newQty };
      }),
    );
  }

  function removeItem(id: string) {
    setCart((c) => c.filter((i) => i.id !== id));
  }

  function clearAll(skipConfirm = false) {
    if (cart.length && (skipConfirm || confirm("مسح السلة بالكامل؟"))) {
      setCart([]);
      setReceivedAmount(0);
      setSelectedCustomer(null);
      setInvoiceDiscountPct(0);
      setInvoiceDiscountYER(0);
      setTaxEnabled(false);
      setTaxRate(0);
      setNotes("");
      setReferenceNo("");
    }
  }

  async function postSale(printAfterPosting = true) {
    if (postingRef.current) return;
    if (cart.length === 0) {
      toast.error("السلة فارغة");
      return;
    }
    if (!selectedWarehouse) {
      toast.error("اختر مستودع");
      return;
    }
    if (paymentMethod !== "credit" && receivedAmount < totals.total) {
      toast.error("المبلغ المستلم أقل من الإجمالي");
      return;
    }
    if (!canAction("sales.post")) {
      toast.error("غير مصرح بالترحيل");
      return;
    }

    postingRef.current = true;
    setIsPosting(true);
    try {
      const invoice = await saveSaleDraft({
        customerId: selectedCustomer?.id ?? null,
        customerName: selectedCustomer?.name ?? "نقدي",
        warehouseId: selectedWarehouse,
        paymentMethod,
        onCredit: paymentMethod === "credit",
        headerDiscountYer: totals.invoiceDiscount,
        headerTaxYer: totals.tax,
        notes: [notes || `بيع سريع - ${paymentMethod}`, referenceNo ? `مرجع: ${referenceNo}` : ""]
          .filter(Boolean)
          .join(" · "),
        lines: cart.map((item) => ({
          productId: item.product.id,
          quantity: item.qty,
          unitPriceYer: item.price,
          tier: item.tier,
          warehouseId: item.warehouseId,
          unitName: item.unitName,
          lineDiscountYer: item.lineDiscountYER,
          note: item.note,
        })),
      });
      const invoiceNumber = invoice.number;
      const posted = await postSaleDocument(invoice.id);
      setPendingInvoice(posted === "queued" ? String(invoiceNumber) : null);
      if (posted === "queued") toast.info("حُفظت الفاتورة بانتظار الترحيل");
      if (posted === "posted") {
        const text = [
          `فاتورة مبيعات #${invoiceNumber}`,
          `العميل: ${selectedCustomer?.name || "نقدي"}`,
          ...cart.map(
            (item) =>
              `${item.product.name} × ${item.qty} = ${(item.price * item.qty - item.lineDiscountYER).toFixed(2)} ر.ي`,
          ),
          `الخصم: ${totals.invoiceDiscount.toFixed(2)} ر.ي`,
          `الضريبة: ${totals.tax.toFixed(2)} ر.ي`,
          `الإجمالي: ${totals.total.toFixed(2)} ر.ي`,
        ].join("\n");
        setLastInvoice({
          number: String(invoiceNumber),
          text,
          pdf: {
            number: String(invoiceNumber),
            date: new Date().toLocaleString("en-GB"),
            customer: selectedCustomer?.name || "نقدي",
            businessName: settings?.business_name || settings?.shop_name || "فاتورة مبيعات",
            address: settings?.address ?? null,
            phone: settings?.contact_numbers || settings?.phone || null,
            logoUrl: settings?.logo_url ?? null,
            items: cart.map((item) => ({
              name: item.product.name,
              quantity: item.qty,
              unitPrice: item.price,
              total: item.price * item.qty - item.lineDiscountYER,
            })),
            subtotal: totals.subtotal,
            discount: totals.discount + totals.invoiceDiscount,
            tax: totals.tax,
            total: totals.total,
          },
        });
      }

      if (printAfterPosting && posted === "posted") printReceipt(invoice.id, invoiceNumber);
      if (posted === "posted") toast.success(`تم البيع السريع #${invoiceNumber}`);
      clearAll(true);
    } catch (e: unknown) {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        toast.error("تعذر إتمام الفاتورة دون اتصال. أعد الاتصال وتحقق من المسودات قبل المحاولة.");
      } else {
        toast.error(e instanceof Error ? e.message : String(e));
      }
    } finally {
      postingRef.current = false;
      setIsPosting(false);
    }
  }

  async function sharePdf() {
    if (!lastInvoice || sharingPdf) return;
    setSharingPdf(true);
    try {
      const result = await shareInvoicePdf(lastInvoice.pdf);
      if (result === "downloaded") toast.info("تم تنزيل الفاتورة؛ يمكنك إرفاقها في واتساب");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تجهيز الفاتورة");
    } finally {
      setSharingPdf(false);
    }
  }

  function printReceipt(invId: string, num: string) {
    const win = window.open("", "_blank", "width=320,height=600");
    if (!win) return;
    win.document.write(`
      <html dir="rtl"><head><meta charset="UTF-8"><style>
        body{font-family:monospace,Arial;font-size:11px;padding:8px;margin:0}
        .c{text-align:center}.b{font-weight:bold}.r{text-align:right}.l{text-align:left}
        .flex{display:flex;justify-content:space-between;margin:2px 0}
        hr{border:none;border-top:1px dashed #000;margin:4px 0}
        .totals{font-size:12px}
        @media print{body{margin:0;padding:4px}}
      </style></head><body onload="window.print();setTimeout(()=>window.close(),500)">
        <div class="c b">فاتورة بيع سريع</div>
        <div class="c">#${escapeReceiptText(num)}</div>
        <div class="c">${new Date().toLocaleString("ar-SA")}</div>
        <div class="c">${escapeReceiptText(selectedCustomer?.name || "نقدي")}</div>
        <hr>
        ${cart
          .map(
            (i) => `
          <div class="flex"><span>${escapeReceiptText(i.product.name)} × ${i.qty}</span><span>${(i.price * i.qty).toFixed(2)}</span></div>
          ${i.lineDiscountYER > 0 ? `<div class="flex"><span>  خصم ${i.lineDiscountPct}%</span><span>-${i.lineDiscountYER.toFixed(2)}</span></div>` : ""}
        `,
          )
          .join("")}
        <hr>
        <div class="flex"><span>المجموع</span><span>${totals.subtotal.toFixed(2)}</span></div>
        ${totals.discount > 0 ? `<div class="flex text-success"><span>خصم سطور</span><span>-${totals.discount.toFixed(2)}</span></div>` : ""}
        ${totals.invoiceDiscount > 0 ? `<div class="flex text-success"><span>خصم فاتورة</span><span>-${totals.invoiceDiscount.toFixed(2)}</span></div>` : ""}
        ${taxEnabled ? `<div class="flex"><span>ضريبة (${taxRate}%)</span><span>${totals.tax.toFixed(2)}</span></div>` : ""}
        <div class="flex b totals"><span>الإجمالي</span><span>${totals.total.toFixed(2)}</span></div>
        <hr>
        <div class="flex"><span>${paymentMethod === "cash" ? "نقدي" : paymentMethod === "card" ? "بطاقة" : paymentMethod === "wallet" ? "محفظة" : "آجل"}</span><span>${paymentMethod === "credit" ? "0" : totals.total.toFixed(2)}</span></div>
        ${paymentMethod === "cash" ? `<div class="flex"><span>المستلم</span><span>${receivedAmount.toFixed(2)}</span></div><div class="flex b"><span>الباقي</span><span>${change.toFixed(2)}</span></div>` : ""}
        ${notes ? `<div class="c text-xs">${escapeReceiptText(notes)}</div>` : ""}
        <hr><div class="c">شكراً لتعاملكم</div>
      </body></html>
    `);
    win.document.close();
  }

  function handleCameraBarcode(code: string) {
    const product = findByCode(products, code);
    if (!product) {
      toast.error("الصنف غير موجود");
      return;
    }
    addToCart(product);
  }

  function handleProductSearch(e: React.KeyboardEvent<HTMLInputElement>, barcodeOnly = false) {
    if (e.key === "Enter") {
      const code = e.currentTarget.value.trim();
      if (!code) return;
      e.preventDefault();
      if (barcodeOnly) e.currentTarget.value = "";
      const product =
        findByCode(products, code) ??
        (!barcodeOnly && matchingProducts.length === 1 ? matchingProducts[0] : undefined);
      if (!product) {
        toast.error(
          !barcodeOnly && matchingProducts.length > 1 ? "اختر صنفاً من النتائج" : "الصنف غير موجود",
        );
        return;
      }
      if (addToCart(product)) {
        if (!barcodeOnly) {
          setSearchQuery("");
          setShowProductDialog(false);
        }
      }
    }
  }

  function holdCart() {
    if (!cart.length) return;
    const id = crypto.randomUUID();
    setHeldCarts((prev) => [
      ...prev,
      {
        id,
        cart: [...cart],
        customer: selectedCustomer,
        total: totals.total,
        createdAt: new Date().toISOString(),
        taxEnabled,
        taxRate,
        discountMode,
        invoiceDiscountPct,
        invoiceDiscountYER,
        notes,
        referenceNo,
      },
    ]);
    clearAll(true);
    toast.success("تم تعليق الفاتورة");
  }

  function restoreHeld(id: string) {
    if (cart.length) {
      toast.error("علّق الفاتورة الحالية أو امسحها قبل الاسترجاع");
      return false;
    }
    const held = heldCarts.find((h) => h.id === id);
    if (!held) return false;
    setCart(held.cart);
    setSelectedCustomer(held.customer);
    setTaxEnabled(held.taxEnabled);
    setTaxRate(held.taxRate);
    setDiscountMode(held.discountMode);
    setInvoiceDiscountPct(held.invoiceDiscountPct);
    setInvoiceDiscountYER(held.invoiceDiscountYER);
    setNotes(held.notes);
    setReferenceNo(held.referenceNo);
    setHeldCarts((prev) => prev.filter((h) => h.id !== id));
    toast.success("تم استرجاع الفاتورة المعلقة");
    return true;
  }

  function deleteHeld(id: string) {
    setHeldCarts((prev) => prev.filter((h) => h.id !== id));
  }

  function addCalculatorValue(val: string) {
    setCalculatorValue((prev) => prev + val);
  }

  function applyCalculator() {
    if (!calculatorValue) return;
    const val = Math.max(0, parseFloat(calculatorValue));
    if (!Number.isFinite(val)) return;
    const base = Math.max(0, totals.subtotal - totals.discount);
    if (paymentMethod === "cash") {
      setReceivedAmount(val);
    } else if (discountMode === "percent") {
      const percent = Math.min(100, val);
      setInvoiceDiscountPct(percent);
      const discount = Math.round(((base * percent) / 100) * 100) / 100;
      setInvoiceDiscountYER(discount);
    } else {
      const discount = Math.min(base, val);
      setInvoiceDiscountYER(discount);
      const pct = base > 0 ? Math.round((discount / base) * 100 * 100) / 100 : 0;
      setInvoiceDiscountPct(pct);
    }
    setCalculatorValue("");
    setShowCalculator(false);
  }

  return (
    <AppShell title="المبيعات السريعة">
      <div className="space-y-6" dir="rtl">
        <SalesDocumentHeader
          mode="quick"
          status={
            <Badge variant="secondary" className="bg-success-soft text-success">
              فاتورة جديدة
            </Badge>
          }
          actions={
            <>
              <div className="flex flex-wrap items-center gap-3">
                <Label htmlFor="quick-warehouse" className="text-muted-foreground">
                  المستودع
                </Label>
                <Select value={selectedWarehouse} onValueChange={setSelectedWarehouse}>
                  <SelectTrigger id="quick-warehouse" className="w-56 max-w-full">
                    <SelectValue placeholder="اختر المستودع" />
                  </SelectTrigger>
                  <SelectContent>
                    {warehouses.map((w) => (
                      <SelectItem key={w.id} value={w.id}>
                        {w.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-wrap gap-2">
                <Dialog>
                  <DialogTrigger asChild>
                    <Button variant="outline">
                      <Keyboard /> اختصارات الكاشير
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>اختصارات الكاشير</DialogTitle>
                      <DialogDescription>
                        استخدم الاختصارات عندما لا يكون المؤشر داخل حقل كتابة.
                      </DialogDescription>
                    </DialogHeader>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                      <dt>
                        <kbd dir="ltr">F1</kbd>
                      </dt>
                      <dd>اختيار العميل</dd>
                      <dt>
                        <kbd dir="ltr">F2</kbd>
                      </dt>
                      <dd>البحث عن صنف</dd>
                      <dt>
                        <kbd dir="ltr">F3</kbd>
                      </dt>
                      <dd>إدخال المبلغ المستلم</dd>
                      <dt>
                        <kbd dir="ltr">F4</kbd>
                      </dt>
                      <dd>عرض الفواتير المعلقة</dd>
                      <dt>
                        <kbd dir="ltr">Ctrl + Enter</kbd>
                      </dt>
                      <dd>ترحيل الفاتورة والطباعة</dd>
                      <dt>
                        <kbd dir="ltr">*</kbd>
                      </dt>
                      <dd>الانتقال إلى حقل الباركود</dd>
                    </dl>
                  </DialogContent>
                </Dialog>
                <Button variant="outline" onClick={() => setShowCalculator(true)}>
                  <Calculator />
                  حاسبة المبلغ
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setShowHoldDialog(true)}
                  disabled={!heldCarts.length}
                >
                  <Receipt />
                  الفواتير المعلقة ({heldCarts.length})
                </Button>
              </div>
            </>
          }
        />
        {pendingInvoice && (
          <p
            role="status"
            className="rounded-lg border border-border bg-warning-soft p-3 text-sm text-warning-foreground"
          >
            حُفظت الفاتورة رقم {pendingInvoice} للمزامنة. تحقق من حالة ترحيلها قبل إعادة البيع.
          </p>
        )}
        <main className="grid items-start gap-6 lg:grid-cols-[minmax(16rem,0.85fr)_minmax(0,1.8fr)]">
          <div className="min-w-0 space-y-5">
            <section className="space-y-4" aria-label="قائمة الأصناف">
              <h2 className="text-lg font-bold">الأصناف</h2>
              <div className="grid gap-3">
                <div className="space-y-2">
                  <Label htmlFor="quick-search">البحث عن صنف</Label>
                  <div className="relative">
                    <Search className="absolute start-3 top-1/2 size-5 -translate-y-1/2 text-primary" />
                    <Input
                      id="quick-search"
                      ref={searchInputRef}
                      placeholder="اسم الصنف أو الكود أو الباركود"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="ps-11"
                      onKeyDown={(e) => handleProductSearch(e)}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    اضغط Enter لإضافة نتيجة واحدة أو مسح كود مطابق
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="quick-barcode">الباركود</Label>
                  <div className="flex gap-2">
                    <div className="relative min-w-0 flex-1">
                      <Barcode className="absolute start-3 top-1/2 size-5 -translate-y-1/2 text-primary" />
                      <Input
                        id="quick-barcode"
                        ref={barcodeInputRef}
                        placeholder="رقم الباركود"
                        onKeyDown={(e) => handleProductSearch(e, true)}
                        className="ps-11"
                      />
                    </div>
                    <BarcodeScanner onDetected={handleCameraBarcode} />
                  </div>
                </div>
              </div>
              <div
                className="max-h-[40vh] overflow-auto border rounded-lg divide-y lg:max-h-[65vh]"
                aria-label="نتائج بحث الأصناف"
              >
                {matchingProducts.slice(0, 50).map((p) => (
                  <Button
                    key={p.id}
                    variant="ghost"
                    className="w-full justify-between gap-3 rounded-none px-4 py-3 text-start"
                    onClick={() => {
                      if (addToCart(p)) setSearchQuery("");
                    }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold">{p.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {p.code} · المتوفر: {formatNumber(qty(p.id, selectedWarehouse))}
                      </div>
                    </div>
                    <span className="font-bold tabular-nums text-primary">
                      {p.price.toFixed(2)} ر.ي
                    </span>
                    <Plus className="size-4" />
                  </Button>
                ))}
                {matchingProducts.length === 0 && (
                  <p className="p-4 text-center text-muted-foreground">لا توجد أصناف مطابقة</p>
                )}
              </div>
              {matchingProducts.length > 50 && (
                <p className="text-xs text-muted-foreground">
                  تظهر أول 50 نتيجة؛ ابحث لتضييق القائمة.
                </p>
              )}
            </section>
          </div>
          <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="min-w-0 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-secondary px-4 py-3">
                <div className="flex items-center gap-3">
                  <User className="size-5 text-primary" />
                  <div>
                    <div className="text-xs text-muted-foreground">العميل</div>
                    <div className="font-bold">{selectedCustomer?.name || "عميل نقدي"}</div>
                  </div>
                </div>
                <Button
                  variant="outline"
                  onClick={() => {
                    setCustomerQuery("");
                    setShowCustomerDialog(true);
                  }}
                >
                  <Contact />
                  تغيير العميل
                </Button>
              </div>
              <section aria-label="أصناف البيع" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="flex items-center gap-2 text-lg font-bold">
                    <ShoppingCart className="size-5 text-primary" />
                    أصناف الفاتورة <Badge variant="secondary">{cart.length}</Badge>
                  </h2>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setSearchQuery("");
                      setShowProductDialog(true);
                    }}
                  >
                    <Plus />
                    اختيار صنف
                  </Button>
                </div>
                {!cart.length ? (
                  <div className="flex min-h-64 flex-col items-center justify-center gap-3 border border-dashed rounded-lg bg-card text-muted-foreground">
                    <ShoppingCart className="size-12 text-primary/40" />
                    <p className="text-lg font-bold">لا توجد أصناف في الفاتورة</p>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setSearchQuery("");
                        setShowProductDialog(true);
                      }}
                    >
                      <Plus />
                      اختيار صنف
                    </Button>
                  </div>
                ) : (
                  <div className="divide-y border-y">
                    {cart.map((item, index) => (
                      <article
                        key={item.id}
                        className="grid items-center gap-4 bg-card py-4 sm:grid-cols-[minmax(0,1fr)_9rem_9rem]"
                      >
                        <div className="flex gap-3">
                          <span className="flex size-8 shrink-0 items-center justify-center rounded bg-secondary text-sm font-bold text-primary">
                            {index + 1}
                          </span>
                          <div className="min-w-0">
                            <h3 className="text-base font-bold">{item.product.name}</h3>
                            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                              <span>{item.product.code}</span>
                              <span>{item.unitName}</span>
                              <span className="flex items-baseline gap-1">
                                سعر الوحدة:
                                {canAction("sales.override_price") ? (
                                  <Input
                                    type="number"
                                    step="0.01"
                                    value={item.price}
                                    onChange={(e) => {
                                      const n = Number(e.target.value) || 0;
                                      updateLine(item.id, { price: n });
                                    }}
                                    className="w-24 text-xs text-center font-bold tabular-nums"
                                    readOnly={!canAction("sales.override_price")}
                                  />
                                ) : (
                                  <b className="text-foreground">{item.price.toFixed(2)}</b>
                                )}
                                <span className="text-muted-foreground">ر.ي</span>
                              </span>
                            </div>
                            {item.lineDiscountPct > 0 && (
                              <span className="text-xs text-success">
                                خصم {item.lineDiscountPct}%
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex h-11 items-center justify-between rounded-md border bg-card">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => updateQty(item.id, -1)}
                            aria-label={`تقليل كمية ${item.product.name}`}
                            title="تقليل الكمية"
                          >
                            <Minus />
                          </Button>
                          <span className="w-10 text-center text-lg font-bold tabular-nums">
                            {item.qty}
                          </span>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => updateQty(item.id, 1)}
                            aria-label={`زيادة كمية ${item.product.name}`}
                            title="زيادة الكمية"
                          >
                            <Plus />
                          </Button>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="text-xs text-muted-foreground">إجمالي الصنف</div>
                            <div dir="ltr" className="text-lg font-bold tabular-nums text-primary">
                              {(item.price * item.qty - item.lineDiscountYER).toFixed(2)}
                            </div>
                          </div>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => removeItem(item.id)}
                            className="text-destructive"
                            aria-label={`حذف ${item.product.name}`}
                            title="حذف الصنف"
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap justify-between gap-3">
                  <Button variant="outline" onClick={holdCart} disabled={!cart.length}>
                    <ArrowLeftRight />
                    تعليق الفاتورة
                  </Button>
                  <Button
                    variant="ghost"
                    className="text-destructive"
                    onClick={() => clearAll()}
                    disabled={!cart.length}
                  >
                    <Trash2 />
                    مسح الفاتورة
                  </Button>
                </div>
              </section>
              <details className="border-t pt-4">
                <summary className="cursor-pointer font-bold text-muted-foreground">
                  الخصم والملاحظات والمرجع
                </summary>
                <div className="max-w-lg py-3">
                  {" "}
                  {/* Discount Section */}
                  <div className="pt-2 border-t space-y-1">
                    <Label htmlFor="quick-discount">خصم على الفاتورة</Label>
                    <div className="flex gap-2">
                      <Select
                        value={discountMode}
                        onValueChange={(value) => {
                          if (value === "percent" || value === "amount") setDiscountMode(value);
                        }}
                      >
                        <SelectTrigger className="w-24">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="percent">%</SelectItem>
                          <SelectItem value="amount">مبلغ</SelectItem>
                        </SelectContent>
                      </Select>
                      <Input
                        id="quick-discount"
                        type="number"
                        step={discountMode === "percent" ? "0.1" : "0.01"}
                        min="0"
                        max={discountMode === "percent" ? 100 : totals.subtotal - totals.discount}
                        value={discountMode === "percent" ? invoiceDiscountPct : invoiceDiscountYER}
                        onChange={(e) => {
                          const base = Math.max(0, totals.subtotal - totals.discount);
                          const val = Math.max(
                            0,
                            Math.min(
                              discountMode === "percent" ? 100 : base,
                              parseFloat(e.target.value) || 0,
                            ),
                          );
                          if (discountMode === "percent") {
                            setInvoiceDiscountPct(val);
                            setInvoiceDiscountYER(Math.round(((base * val) / 100) * 100) / 100);
                          } else {
                            setInvoiceDiscountYER(val);
                            setInvoiceDiscountPct(
                              base > 0 ? Math.round((val / base) * 100 * 100) / 100 : 0,
                            );
                          }
                        }}
                        className="flex-1"
                      />
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => {
                          setInvoiceDiscountPct(0);
                          setInvoiceDiscountYER(0);
                        }}
                        title="إزالة الخصم"
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                    {totals.invoiceDiscount > 0 && (
                      <p className="text-xs text-success text-center">
                        خصم: {totals.invoiceDiscount.toFixed(2)} ({invoiceDiscountPct}%)
                      </p>
                    )}

                    <Label htmlFor="quick-notes">ملاحظات</Label>
                    <Input
                      id="quick-notes"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="ملاحظات..."
                    />
                    <Label htmlFor="quick-reference">رقم المرجع</Label>
                    <Input
                      id="quick-reference"
                      value={referenceNo}
                      onChange={(e) => setReferenceNo(e.target.value)}
                      placeholder="رقم مرجع (PO، عقد)..."
                    />
                  </div>
                </div>
              </details>
            </div>
            <aside className="min-w-0 space-y-5 border-t pt-5 xl:border-t-0 xl:border-s xl:ps-6 xl:pt-0">
              <SalesTotals
                subtotal={totals.subtotal}
                discount={totals.discount + totals.invoiceDiscount}
                tax={totals.tax}
                total={totals.total}
                count={cart.length}
              />
              <section className="space-y-3 border-t pt-3">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="quick-tax-enabled"
                    checked={taxEnabled}
                    onCheckedChange={(checked) => setTaxEnabled(checked === true)}
                  />
                  <Label htmlFor="quick-tax-enabled">إضافة ضريبة اختيارية</Label>
                </div>
                {taxEnabled && (
                  <div className="space-y-2">
                    <Label htmlFor="quick-tax-rate">نسبة الضريبة (%)</Label>
                    <div className="flex items-baseline gap-2">
                      <Input
                        id="quick-tax-rate"
                        type="number"
                        step="0.1"
                        min="0"
                        max="100"
                        value={taxRate}
                        onChange={(e) =>
                          setTaxRate(Math.max(0, Math.min(100, Number(e.target.value) || 0)))
                        }
                        className="w-24 text-center font-bold tabular-nums"
                      />
                      <span className="text-xs text-muted-foreground">
                        الضريبة: {totals.tax.toFixed(2)} ر.ي (على المجموع بعد الخصم)
                      </span>
                    </div>
                  </div>
                )}
              </section>
              <fieldset className="space-y-3">
                <legend className="mb-3 font-bold">طريقة الدفع</legend>
                <div className="grid grid-cols-2 gap-2">
                  {PAYMENT_METHODS.map((m) => (
                    <Button
                      key={m.id}
                      variant="outline"
                      aria-pressed={paymentMethod === m.id}
                      className={cn(
                        "min-h-14 justify-start",
                        paymentMethod === m.id &&
                          "border-primary bg-secondary text-primary ring-1 ring-primary",
                      )}
                      onClick={() => setPaymentMethod(m.id)}
                    >
                      <m.icon />
                      <span>{m.name}</span>
                      {paymentMethod === m.id && <CheckCircle2 className="ms-auto" />}
                    </Button>
                  ))}
                </div>
              </fieldset>
              {paymentMethod !== "credit" ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="quick-received">المبلغ المستلم / ر.ي</Label>
                    <Button
                      variant="link"
                      size="sm"
                      onClick={() => setReceivedAmount(totals.total)}
                      disabled={!cart.length}
                    >
                      المبلغ كاملًا
                    </Button>
                  </div>
                  <Input
                    id="quick-received"
                    ref={receivedInputRef}
                    type="number"
                    step="0.1"
                    value={receivedAmount}
                    onChange={(e) => setReceivedAmount(Number(e.target.value) || 0)}
                    className="min-h-14 text-center text-2xl font-bold tabular-nums"
                    placeholder="0.00"
                    autoComplete="off"
                  />
                  <div
                    className={cn(
                      "flex justify-between gap-3 rounded-md px-3 py-3 font-bold",
                      change >= 0
                        ? "bg-success-soft text-success"
                        : "bg-danger-soft text-destructive",
                    )}
                  >
                    <span>{change >= 0 ? "الباقي للعميل" : "المبلغ الناقص"}</span>
                    <span dir="ltr" className="tabular-nums">
                      {Math.abs(change).toFixed(2)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-2 border-s-4 border-warning bg-warning-soft p-4 text-warning-foreground">
                  <div className="flex items-center gap-2 font-bold">
                    <RotateCcw className="size-4" />
                    بيع آجل
                  </div>
                  <p className="text-sm">
                    {selectedCustomer ? selectedCustomer.name : "لم يتم اختيار عميل"}
                  </p>
                </div>
              )}
              <Button
                className={cn(
                  "w-full min-h-14 text-base",
                  paymentMethod === "credit"
                    ? "bg-warning text-warning-foreground hover:bg-warning/90"
                    : "bg-success text-success-foreground hover:bg-success/90",
                )}
                onClick={() => postSale()}
                disabled={
                  isPosting ||
                  cart.length === 0 ||
                  (paymentMethod !== "credit" && receivedAmount < totals.total)
                }
              >
                <CheckCircle2 />
                {isPosting
                  ? "جارٍ إتمام البيع…"
                  : paymentMethod === "credit"
                    ? "إتمام البيع الآجل وطباعة"
                    : "إتمام البيع وطباعة"}
              </Button>
              <Button
                variant="outline"
                className="w-full min-h-12"
                onClick={() => postSale(false)}
                disabled={
                  isPosting ||
                  cart.length === 0 ||
                  (paymentMethod !== "credit" && receivedAmount < totals.total)
                }
              >
                ترحيل الفاتورة بدون طباعة
              </Button>
              {lastInvoice ? (
                <Button variant="outline" className="w-full min-h-12" asChild>
                  <a
                    href={buildWhatsAppUrl(lastInvoice.text)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    مشاركة الفاتورة #{lastInvoice.number} عبر واتساب
                  </a>
                </Button>
              ) : (
                <Button variant="outline" className="w-full min-h-12" disabled>
                  مشاركة الفاتورة عبر واتساب
                </Button>
              )}
              <Button
                variant="outline"
                className="w-full min-h-12"
                disabled={!lastInvoice || sharingPdf}
                onClick={sharePdf}
              >
                {sharingPdf ? "جارٍ تجهيز الفاتورة…" : "مشاركة أو تنزيل الفاتورة PDF"}
              </Button>
            </aside>
          </div>
        </main>
      </div>

      {/* Customer Dialog */}
      <Dialog open={showCustomerDialog} onOpenChange={setShowCustomerDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>اختر عميل</DialogTitle>
            <DialogDescription>العملاء</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 p-4">
            <Input
              aria-label="البحث عن عميل"
              placeholder="بحث عميل..."
              value={customerQuery}
              onChange={(e) => setCustomerQuery(e.target.value)}
            />
            <div className="max-h-64 overflow-y-auto space-y-1">
              <Button
                variant="outline"
                className="w-full justify-start"
                onClick={() => {
                  setSelectedCustomer(null);
                  setShowCustomerDialog(false);
                }}
              >
                <User className="h-4 w-4 mr-2" /> نقدي (بدون عميل)
              </Button>
              {customers
                .filter((c) => c.name.toLowerCase().includes(customerQuery.toLowerCase()))
                .map((c) => (
                  <Button
                    key={c.id}
                    variant="outline"
                    className="w-full justify-start gap-3"
                    onClick={() => {
                      setSelectedCustomer(c);
                      setShowCustomerDialog(false);
                    }}
                  >
                    <div className="flex-1 text-right">
                      <div className="font-medium">{c.name}</div>
                      <div className="text-xs text-muted-foreground">
                        رصيد: {formatNumber(c.balance_yer || 0)} ر.ي
                      </div>
                    </div>
                  </Button>
                ))}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowCustomerDialog(false)}>
                إلغاء
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* Product Dialog */}
      <Dialog open={showProductDialog} onOpenChange={setShowProductDialog}>
        <DialogContent className="max-w-3xl max-h-[80vh]">
          <DialogHeader>
            <DialogTitle>اختر صنف</DialogTitle>
            <DialogDescription>اكتب للبحث أو امسح باركود</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 p-4">
            <Input
              placeholder="بحث..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => handleProductSearch(e)}
              autoFocus
            />
            <div className="max-h-96 overflow-y-auto grid gap-2 sm:grid-cols-2">
              {matchingProducts.slice(0, 50).map((p) => (
                <Button
                  key={p.id}
                  variant="outline"
                  className="w-full min-h-20 justify-start gap-3 text-start"
                  onClick={() => {
                    if (addToCart(p)) {
                      setSearchQuery("");
                      setShowProductDialog(false);
                    }
                  }}
                >
                  <div className="flex-1 text-start">
                    <div className="font-medium">{p.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {p.code} • {p.price.toFixed(2)} ر.ي
                    </div>
                  </div>
                  <Badge variant="secondary">{formatNumber(qty(p.id, selectedWarehouse))}</Badge>
                </Button>
              ))}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Calculator Dialog */}
      <Dialog open={showCalculator} onOpenChange={setShowCalculator}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>آلة حاسبة</DialogTitle>
          </DialogHeader>
          <div className="p-4 space-y-2">
            <Input
              value={calculatorValue}
              onChange={(e) => setCalculatorValue(e.target.value)}
              readOnly
              className="text-2xl text-right font-bold"
            />
            <div className="grid grid-cols-4 gap-2">
              {[
                "7",
                "8",
                "9",
                "⌫",
                "4",
                "5",
                "6",
                "C",
                "1",
                "2",
                "3",
                "00",
                "0",
                ".",
                "=",
                "Enter",
              ].map((k, i) => (
                <Button
                  key={i}
                  className="h-12"
                  variant={["⌫", "C", "=", "Enter"].includes(k) ? "default" : "outline"}
                  onClick={() => {
                    if (k === "⌫") setCalculatorValue((prev) => prev.slice(0, -1));
                    else if (k === "C") setCalculatorValue("");
                    else if (k === "=" || k === "Enter") applyCalculator();
                    else addCalculatorValue(k);
                  }}
                >
                  {k}
                </Button>
              ))}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Held Carts Dialog */}
      <Dialog open={showHoldDialog} onOpenChange={setShowHoldDialog}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>الفواتير المعلقة ({heldCarts.length})</DialogTitle>
          </DialogHeader>
          <div className="p-4 space-y-2 max-h-96 overflow-y-auto">
            {heldCarts.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">لا توجد فواتير معلقة</p>
            ) : (
              heldCarts.map((h) => (
                <div
                  key={h.id}
                  className="flex items-center justify-between p-3 bg-card border rounded"
                >
                  <div>
                    <div className="font-medium">#{h.id.slice(0, 8)}</div>
                    <div className="text-sm text-muted-foreground">
                      {h.customer?.name || "نقدي"} • {formatNumber(h.total)} ر.ي
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {new Date(h.createdAt).toLocaleString("ar-SA")}
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      onClick={() => {
                        if (restoreHeld(h.id)) setShowHoldDialog(false);
                      }}
                    >
                      استرجاع
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => deleteHeld(h.id)}>
                      حذف
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
