import { searchPeople, searchProductRows, searchRows } from "@/lib/arabic";
import { useState, useEffect, useMemo, useCallback } from "react";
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
  FileText,
  Mail,
  Copy,
  Eye,
  Download,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Calendar,
  Truck,
  User,
  DollarSign,
  Tag,
  Package,
  Receipt,
  ArrowLeftRight,
  Clock,
  MoreHorizontal,
  Zap,
  Calculator,
  MessageSquare,
  RefreshCw,
  Send,
  X,
  Edit,
  Check,
  Flag,
  PackageCheck,
  Truck as TruckIcon,
  Box,
  CheckSquare,
  MapPin,
  Navigation,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { useInventory, type Product } from "@/hooks/use-inventory";
import { useAuth } from "@/lib/use-auth";
import { findByCode, PRICE_TIERS, type PriceKey } from "@/lib/inventory-utils";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import { cn } from "@/lib/utils";
import { formatCurrency, formatNumber } from "@/lib/arabic";

export const Route = createFileRoute("/sales/delivery")({
  head: () => ({
    meta: [
      { title: "أذون التسليم | نظام المخزون الذكي" },
      { name: "description", content: "إدارة أذون التسليم والاستلام" },

      { property: "og:title", content: "أذون التسليم | نظام المخزون الذكي" },
      { property: "og:description", content: "إدارة أذون التسليم والاستلام" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: DeliveryNotesPage,
});

type Customer = Tables<"customers">;
type SalesRep = Tables<"sales_representatives">;
type Warehouse = Tables<"warehouses">;
type SalesInvoice = Tables<"sales_invoices"> & { items?: Tables<"sales_items">[] };
type DeliveryNote = Tables<"delivery_notes"> & { items?: Tables<"delivery_note_items">[] };

type DeliveryItem = {
  id: string;
  product: Product;
  qty: number;
  price: number;
  tier: PriceKey;
  warehouseId: string;
  unitName: string;
  note: string;
};

const PRICE_TIER_LABELS: Record<PriceKey, string> = {
  price: "تجزئة",
  price_wholesale: "جملة",
  price_half: "نصف جملة",
  price_bulk: "كمية",
  price_special: "خاص",
};

const DELIVERY_STATUSES = [
  {
    value: "draft",
    label: "مسودة",
    color: "bg-warning-soft text-warning-foreground",
    icon: "FileText",
  },
  {
    value: "pending",
    label: "قيد التجهيز",
    color: "bg-warning-soft text-warning-foreground",
    icon: "Box",
  },
  {
    value: "out_for_delivery",
    label: "قيد التوصيل",
    color: "bg-secondary text-primary",
    icon: "TruckIcon",
  },
  {
    value: "delivered",
    label: "تم التسليم",
    color: "bg-success-soft text-success",
    icon: "CheckCircle2",
  },
  { value: "partial", label: "تسليم جزئي", color: "bg-info-soft text-info", icon: "PackageCheck" },
  {
    value: "returned",
    label: "مرتجع",
    color: "bg-danger-soft text-destructive",
    icon: "RotateCcw",
  },
  { value: "cancelled", label: "ملغي", color: "bg-muted text-muted-foreground", icon: "X" },
] as const;

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  FileText,
  Box,
  TruckIcon,
  CheckCircle2,
  PackageCheck,
  RotateCcw,
  X,
};

function DeliveryNotesPage() {
  const { canAction, session } = useAuth();
  const user = session?.user;
  const { products: inventoryProducts, qty } = useInventory();
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [reps, setReps] = useState<SalesRep[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [invoices, setInvoices] = useState<SalesInvoice[]>([]);
  const [deliveryNotes, setDeliveryNotes] = useState<DeliveryNote[]>([]);
  const [cart, setCart] = useState<DeliveryItem[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [selectedRep, setSelectedRep] = useState<string>("");
  const [selectedWarehouse, setSelectedWarehouse] = useState<string>("");
  const [selectedInvoice, setSelectedInvoice] = useState<SalesInvoice | null>(null);
  const [deliveryDate, setDeliveryDate] = useState(new Date().toISOString().slice(0, 10));
  const [driverName, setDriverName] = useState("");
  const [vehicleNo, setVehicleNo] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [customerSearch, setCustomerSearch] = useState("");
  const [showInvoiceSearch, setShowInvoiceSearch] = useState(false);
  const [showProductSearch, setShowProductSearch] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [status, setStatus] = useState<
    "draft" | "pending" | "out_for_delivery" | "delivered" | "partial" | "returned" | "cancelled"
  >("draft");
  const [deliveryId, setDeliveryId] = useState<string | null>(null);
  const [deliveryNumber, setDeliveryNumber] = useState<string>("");
  const [showCustomerDialog, setShowCustomerDialog] = useState(false);
  const [filterStatus, setFilterStatus] = useState<string>("all");

  const loadDeliveryNotes = useCallback(async () => {
    let query = supabase
      .from("delivery_notes")
      .select("*, delivery_note_items(*)")
      .order("created_at", { ascending: false })
      .limit(100);
    if (filterStatus !== "all") query = query.eq("status", filterStatus);
    const { data } = await query;
    setDeliveryNotes(data ?? []);
  }, [filterStatus]);

  const loadInvoicesForCustomer = useCallback(async (customerId: string) => {
    const { data } = await supabase
      .from("sales_invoices")
      .select("*, sales_items(*)")
      .eq("customer_id", customerId)
      .eq("status", "posted")
      .order("created_at", { ascending: false })
      .limit(50);
    setInvoices(data ?? []);
  }, []);

  useEffect(() => {
    setProducts(inventoryProducts);
  }, [inventoryProducts]);
  useEffect(() => {
    Promise.all([
      supabase.from("customers").select("*").eq("active", true).order("name"),
      supabase.from("sales_representatives").select("*").eq("active", true).order("name"),
      supabase.from("warehouses").select("*").order("name"),
    ]).then(([c, r, w]) => {
      setCustomers(c.data ?? []);
      setReps(r.data ?? []);
      setWarehouses(w.data ?? []);
      if (w.data?.[0]) setSelectedWarehouse(w.data[0].id);
    });
    loadDeliveryNotes();
  }, [loadDeliveryNotes]);

  useEffect(() => {
    if (selectedCustomer) loadInvoicesForCustomer(selectedCustomer.id);
    else setInvoices([]);
  }, [selectedCustomer, loadInvoicesForCustomer]);

  const filteredProducts = useMemo(
    () => searchProductRows(products, searchQuery),
    [products, searchQuery],
  );

  const filteredInvoices = useMemo(
    () => searchRows(invoices, searchQuery, (row) => [row.number, row.customer_name]),
    [invoices, searchQuery],
  );

  const filteredNotes = useMemo(
    () => searchRows(deliveryNotes, searchQuery, (row) => [row.number, row.customer_name]),
    [deliveryNotes, searchQuery],
  );

  const totals = useMemo(() => {
    let subtotal = 0;
    for (const item of cart) {
      subtotal += item.price * item.qty;
    }
    return { subtotal, totalQty: cart.reduce((s, i) => s + i.qty, 0) };
  }, [cart]);

  async function addFromInvoice(
    product: Product,
    invoice: SalesInvoice,
    line: Tables<"sales_items">,
  ) {
    if (!selectedWarehouse) {
      toast.error("اختر مستودع أولاً");
      return;
    }
    const existing = cart.find(
      (i) => i.product.id === product.id && i.price === line.unit_price_yer,
    );
    if (existing) {
      if (existing.qty >= line.quantity) {
        toast.error("الكمية تتجاوز الكمية الأصلية");
        return;
      }
      setCart((c) => c.map((i) => (i.id === existing.id ? { ...i, qty: i.qty + 1 } : i)));
    } else {
      setCart((c) => [
        ...c,
        {
          id: crypto.randomUUID(),
          product,
          qty: 1,
          price: line.unit_price_yer,
          tier: "price",
          warehouseId: selectedWarehouse,
          unitName: product.unit,
          note: `من فاتورة #${invoice.number}`,
        },
      ]);
    }
    setShowInvoiceSearch(false);
    setSearchQuery("");
    toast.success(`أضيف ${product.name} من فاتورة #${invoice.number}`);
  }

  async function addToCart(product: Product) {
    if (!selectedWarehouse) {
      toast.error("اختر مستودع أولاً");
      return;
    }
    const stock = qty(product.id, selectedWarehouse);
    if (stock <= 0) {
      toast.error("غير متوفر في المخزن المحدد");
      return;
    }
    const existing = cart.find(
      (i) => i.product.id === product.id && i.price === product.price && i.tier === "price",
    );
    if (existing) {
      if (existing.qty >= stock) {
        toast.error("الكمية تتجاوز المخزون");
        return;
      }
      setCart((c) => c.map((i) => (i.id === existing.id ? { ...i, qty: i.qty + 1 } : i)));
    } else {
      setCart((c) => [
        ...c,
        {
          id: crypto.randomUUID(),
          product,
          qty: 1,
          price: product.price,
          tier: "price",
          warehouseId: selectedWarehouse,
          unitName: product.unit,
          note: "",
        },
      ]);
    }
    setShowProductSearch(false);
    setSearchQuery("");
    toast.success(`أضيف ${product.name}`);
  }

  function updateLine(id: string, patch: Partial<DeliveryItem>) {
    setCart((c) => c.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  function removeLine(id: string) {
    setCart((c) => c.filter((i) => i.id !== id));
  }

  function buildPayload(
    st:
      "draft" | "pending" | "out_for_delivery" | "delivered" | "partial" | "returned" | "cancelled",
  ) {
    return {
      customer_id: selectedCustomer?.id ?? null,
      customer_name: selectedCustomer?.name ?? "نقدي",
      warehouse_id: selectedWarehouse,
      currency_code: "YER",
      exchange_rate_to_yer: 1,
      subtotal_yer: totals.subtotal,
      total_qty: totals.totalQty,
      status: st,
      notes,
      delivery_date: deliveryDate,
      driver_name: driverName,
      vehicle_no: vehicleNo,
      delivery_address: deliveryAddress,
      sales_rep_id: selectedRep || null,
      source_invoice_id: selectedInvoice?.id ?? null,
    };
  }

  async function saveDraft() {
    if (!cart.length) {
      toast.error("أضف أصنافاً أولاً");
      return;
    }
    if (!selectedWarehouse) {
      toast.error("اختر مستودع");
      return;
    }
    setIsSaving(true);
    try {
      const payload = buildPayload("draft");
      if (deliveryId) {
        await supabase.from("delivery_notes").update(payload).eq("id", deliveryId);
        await supabase.from("delivery_note_items").delete().eq("delivery_id", deliveryId);
      } else {
        const { data: inv } = await supabase
          .from("delivery_notes")
          .insert(payload)
          .select()
          .single();
        if (!inv) throw new Error("فشل الحفظ");
        setDeliveryId(inv.id);
        setDeliveryNumber(inv.number?.toString() || "");
      }
      const items = cart.map((item, idx) => ({
        delivery_id: deliveryId!,
        product_id: item.product.id,
        quantity: item.qty,
        unit_price_yer: item.price,
        price_tier: item.tier,
        total_yer: item.price * item.qty,
      }));
      await supabase.from("delivery_note_items").insert(items);
      toast.success("حُفظ كمسودة");
      loadDeliveryNotes();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setIsSaving(false);
    }
  }

  async function changeStatus(newStatus: typeof status) {
    if (!deliveryId) {
      await saveDraft();
      if (!deliveryId) return;
    }
    await supabase.from("delivery_notes").update({ status: newStatus }).eq("id", deliveryId);
    setStatus(newStatus);
    toast.success(
      `تم تحديث الحالة إلى ${DELIVERY_STATUSES.find((s) => s.value === newStatus)?.label}`,
    );
    loadDeliveryNotes();
  }

  function printDelivery() {
    if (!deliveryId) return;
    const win = window.open("", "_blank", "width=800,height=1000");
    if (!win) return;
    const statusConfig = DELIVERY_STATUSES.find((s) => s.value === status) || DELIVERY_STATUSES[0];
    win.document.write(`
      <html dir="rtl"><head><meta charset="UTF-8"><style>
        body{font-family:Arial,sans-serif;font-size:12px;padding:20px;margin:0}
        .header{display:flex;justify-content:space-between;margin-bottom:20px}
        .title{font-size:24px;font-weight:bold;color:#059669}
        .info{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-bottom:20px;font-size:11px}
        table{width:100%;border-collapse:collapse;margin-bottom:20px;font-size:11px}
        th,td{border:1px solid #ddd;padding:6px;text-align:right} th{background:#ecfdf5}
        .totals{width:300px;margin-left:auto;font-size:12px}
        .totals tr td{padding:4px 8px} .totals .total-row{font-weight:bold;font-size:14px;background:#ecfdf5}
        .driver-info{background:#f9fafb;padding:15px;margin:20px 0;border-radius:8px}
        @media print{body{padding:0}button{display:none}.no-print{display:none}}
      </style></head><body onload="window.print()">
        <div class="header"><div><div class="title">إذن تسليم</div><div>#${deliveryNumber}</div></div><div style="text-align:left">${new Date().toLocaleString("ar-SA")}</div></div>
        <div class="info">
          <div><b>العميل:</b> ${selectedCustomer?.name || "نقدي"}</div>
          <div><b>المندوب:</b> ${reps.find((r) => r.id === selectedRep)?.name || "-"}</div>
          <div><b>المستودع:</b> ${warehouses.find((w) => w.id === selectedWarehouse)?.name || "-"}</div>
          <div><b>تاريخ التسليم:</b> ${deliveryDate}</div>
          <div><b>السائق:</b> ${driverName || "-"}</div>
          <div><b>المركبة:</b> ${vehicleNo || "-"}</div>
          <div><b>العنوان:</b> ${deliveryAddress || "-"}</div>
          <div><b>فاتورة مصدر:</b> ${selectedInvoice?.number || "متعددة"}</div>
        </div>
        <div class="driver-info">
          <div class="flex gap-4"><div><b>استلمت الأصناف أعلاه بحالة جيدة</b></div><div>توقيع السائق: _______________</div><div>توقيع المستلم: _______________</div></div>
        </div>
        <table><thead><tr><th>#</th><th>الصنف</th><th>الوحدة</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead>
        <tbody>${cart
          .map(
            (item, idx) => `
          <tr><td>${idx + 1}</td><td>${item.product.name}${item.note ? "<br><small>" + item.note + "</small>" : ""}</td><td>${item.unitName}</td><td>${item.qty}</td><td>${item.price.toFixed(2)}</td><td>${(item.price * item.qty).toFixed(2)}</td></tr>`,
          )
          .join("")}</tbody></table>
        <table class="totals"><tr><td>إجمالي الأصناف</td><td>${totals.totalQty}</td></tr><tr class="total-row"><td>إجمالي القيمة</td><td>${totals.subtotal.toFixed(2)}</td></tr></table>
        ${notes ? `<div><b>ملاحظات:</b> ${notes}</div>` : ""}<script>window.onload=()=>{window.print()}</script></body></html>
    `);
    win.document.close();
  }

  function duplicateDelivery() {
    if (!deliveryId) {
      toast.error("لا يوجد إذن للنسخ");
      return;
    }
    setDeliveryId(null);
    setDeliveryNumber("");
    setStatus("draft");
    toast.success("جاهز لحفظ نسخة جديدة");
  }

  function resetForm() {
    setCart([]);
    setSelectedCustomer(null);
    setSelectedRep("");
    setSelectedInvoice(null);
    setDeliveryDate(new Date().toISOString().slice(0, 10));
    setDriverName("");
    setVehicleNo("");
    setDeliveryAddress("");
    setNotes("");
    setDeliveryId(null);
    setDeliveryNumber("");
    setStatus("draft");
  }

  const statusConfig = DELIVERY_STATUSES.find((s) => s.value === status) || DELIVERY_STATUSES[0];
  const StatusIcon = ICON_MAP[statusConfig.icon] ?? FileText;

  return (
    <AppShell>
      <div className="h-full flex flex-col">
        <header className="sticky top-0 z-10 bg-card border-b p-3 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-3">
            <h1 className="font-bold text-xl text-success">أذون التسليم</h1>
            {deliveryNumber && (
              <>
                {" "}
                <Badge variant="secondary">#${deliveryNumber}</Badge>{" "}
              </>
            )}
            <Badge className={statusConfig.color}>
              <StatusIcon className="h-3 w-3 mr-1" />
              {statusConfig.label}
            </Badge>
          </div>
          <div className="flex-1" />
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={saveDraft} disabled={isSaving}>
              <Save className="h-4 w-4 mr-1" /> حفظ مسودة
            </Button>
            <Button variant="outline" size="sm" onClick={printDelivery} disabled={!deliveryId}>
              <Printer className="h-4 w-4 mr-1" /> طباعة
            </Button>
            <Button variant="outline" size="sm" onClick={duplicateDelivery} disabled={!deliveryId}>
              <Copy className="h-4 w-4 mr-1" /> نسخة
            </Button>
            <Button
              className="bg-success text-success-foreground"
              onClick={saveDraft}
              disabled={isSaving}
            >
              <CheckCircle2 className="h-4 w-4 mr-1" /> حفظ
            </Button>
          </div>
        </header>
        <main className="flex-1 overflow-auto p-4">
          <div className="grid lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 space-y-4">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-lg">بيانات إذن التسليم</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                    <div>
                      <Label>العميل *</Label>
                      <div className="flex gap-2">
                        <Select
                          value={selectedCustomer?.id || ""}
                          onValueChange={(v) =>
                            setSelectedCustomer(customers.find((c) => c.id === v) || null)
                          }
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder="اختر عميل" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="">نقدي</SelectItem>
                            {customers.map((c) => (
                              <SelectItem key={c.id} value={c.id}>
                                {c.name} - ${formatNumber(c.balance_yer || 0)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button
                          variant="outline"
                          size="icon"
                          onClick={() => setShowCustomerDialog(true)}
                        >
                          <UserPlus className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                    <div>
                      <Label>المندوب</Label>
                      <Select value={selectedRep} onValueChange={setSelectedRep}>
                        <SelectTrigger>
                          <SelectValue placeholder="اختر" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="">—</SelectItem>
                          {reps.map((r) => (
                            <SelectItem key={r.id} value={r.id}>
                              {r.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label>المستودع *</Label>
                      <Select value={selectedWarehouse} onValueChange={setSelectedWarehouse}>
                        <SelectTrigger>
                          <SelectValue placeholder="اختر" />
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
                    <div>
                      <Label>تاريخ التسليم</Label>
                      <Input
                        type="date"
                        value={deliveryDate}
                        onChange={(e) => setDeliveryDate(e.target.value)}
                      />
                    </div>
                    <div>
                      <Label>السائق</Label>
                      <Input
                        value={driverName}
                        onChange={(e) => setDriverName(e.target.value)}
                        placeholder="اسم السائق"
                      />
                    </div>
                    <div>
                      <Label>رقم المركبة</Label>
                      <Input
                        value={vehicleNo}
                        onChange={(e) => setVehicleNo(e.target.value)}
                        placeholder="رقم اللوحة"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <Label>عنوان التسليم</Label>
                      <textarea
                        value={deliveryAddress}
                        onChange={(e) => setDeliveryAddress(e.target.value)}
                        rows={2}
                        className="w-full border rounded p-2"
                        placeholder="عنوان التسليم الكامل..."
                      />
                    </div>
                    <div className="md:col-span-4">
                      <Label>ملاحظات</Label>
                      <textarea
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        rows={2}
                        className="w-full border rounded p-2"
                        placeholder="ملاحظات إضافية..."
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-col xl:flex-row gap-3 items-start xl:items-center justify-between pb-2">
                  <CardTitle className="text-lg">أصناف التسليم</CardTitle>
                  <div className="flex flex-wrap gap-2 w-full xl:w-auto">
                    <Input
                      placeholder="بحث صنف أو فاتورة..."
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setShowInvoiceSearch(selectedCustomer ? true : false);
                        setShowProductSearch(!selectedCustomer);
                      }}
                      className="w-full sm:w-64"
                    />
                    <Button variant="outline" onClick={() => setShowProductSearch(true)}>
                      <Plus className="h-4 w-4 mr-1" /> إضافة صنف
                    </Button>
                    {selectedCustomer && (
                      <Button variant="outline" onClick={() => setShowInvoiceSearch(true)}>
                        <FileText className="h-4 w-4 mr-1" /> من فاتورة
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-10">#</TableHead>
                          <TableHead>الصنف</TableHead>
                          <TableHead className="w-24">الوحدة</TableHead>
                          <TableHead className="w-20">الكمية</TableHead>
                          <TableHead className="w-24">السعر</TableHead>
                          <TableHead className="w-28">الإجمالي</TableHead>
                          <TableHead className="w-12"></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {cart.length === 0 ? (
                          <TableRow>
                            <TableCell
                              colSpan={7}
                              className="text-center py-8 text-muted-foreground"
                            >
                              {selectedCustomer
                                ? "اختر فاتورة أو ابحث صنف"
                                : "اختر عميل أولاً لعرض فواتيره، أو أضف صنف حر"}
                            </TableCell>
                          </TableRow>
                        ) : (
                          cart.map((item, idx) => (
                            <TableRow key={item.id}>
                              <TableCell className="font-medium">{idx + 1}</TableCell>
                              <TableCell>
                                <div className="font-medium">{item.product.name}</div>
                                {item.note && (
                                  <div className="text-xs text-muted-foreground">{item.note}</div>
                                )}
                              </TableCell>
                              <TableCell>{item.unitName}</TableCell>
                              <TableCell>
                                <Input
                                  type="number"
                                  min="1"
                                  step="1"
                                  value={item.qty}
                                  onChange={(e) => {
                                    const n = Number(e.target.value) || 1;
                                    updateLine(item.id, { qty: n });
                                  }}
                                  className="w-full text-center"
                                />
                              </TableCell>
                              <TableCell>
                                <Input
                                  type="number"
                                  step="0.01"
                                  value={item.price}
                                  onChange={(e) => {
                                    const n = Number(e.target.value) || 0;
                                    updateLine(item.id, { price: n });
                                  }}
                                  className="w-full text-center"
                                />
                              </TableCell>
                              <TableCell className="font-bold text-primary">
                                {(item.price * item.qty).toFixed(2)}
                              </TableCell>
                              <TableCell>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => removeLine(item.id)}
                                  className="text-destructive hover:bg-danger-soft"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                      <TableFooter>
                        <TableRow>
                          <TableCell colSpan={3} className="font-bold text-right">
                            المجاميع
                          </TableCell>
                          <TableCell className="font-bold text-center">{totals.totalQty}</TableCell>
                          <TableCell></TableCell>
                          <TableCell className="font-bold text-xl text-primary">
                            {totals.subtotal.toFixed(2)}
                          </TableCell>
                          <TableCell></TableCell>
                        </TableRow>
                      </TableFooter>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="space-y-4">
              <Card className="sticky top-20">
                <CardHeader>
                  <CardTitle className="text-lg">ملخص التسليم</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex justify-between text-sm">
                    <span>إجمالي الأصناف</span>
                    <span>{totals.totalQty}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span>إجمالي القيمة</span>
                    <span>{totals.subtotal.toFixed(2)}</span>
                  </div>
                  <Separator />
                  <div className="flex justify-between text-xl font-bold text-success">
                    <span>للإيداع</span>
                    <span>{totals.subtotal.toFixed(2)} ر.ي</span>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">إجراءات</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 grid grid-cols-2 gap-2">
                  <Button
                    variant="outline"
                    onClick={saveDraft}
                    disabled={isSaving}
                    className="col-span-2"
                  >
                    <Save className="h-4 w-4 mr-1" /> حفظ مسودة
                  </Button>
                  <Button
                    variant="outline"
                    onClick={printDelivery}
                    disabled={!deliveryId}
                    className="col-span-2"
                  >
                    <Printer className="h-4 w-4 mr-1" /> طباعة إذن التسليم
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => changeStatus("pending")}
                    disabled={!deliveryId || status === "pending"}
                    className="col-span-2 bg-warning text-warning-foreground"
                  >
                    <Box className="h-4 w-4 mr-1" /> قيد التجهيز
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => changeStatus("out_for_delivery")}
                    disabled={!deliveryId || status === "out_for_delivery"}
                    className="col-span-2 bg-primary text-primary-foreground"
                  >
                    <TruckIcon className="h-4 w-4 mr-1" /> خروج للتوصيل
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => changeStatus("delivered")}
                    disabled={!deliveryId || status === "delivered"}
                    className="col-span-2 bg-success text-success-foreground"
                  >
                    <CheckCircle2 className="h-4 w-4 mr-1" /> تم التسليم
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => changeStatus("partial")}
                    disabled={!deliveryId || status === "partial"}
                    className="col-span-2 bg-info text-primary-foreground"
                  >
                    <PackageCheck className="h-4 w-4 mr-1" /> تسليم جزئي
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => changeStatus("returned")}
                    disabled={!deliveryId || status === "returned"}
                    className="col-span-2 bg-destructive text-destructive-foreground"
                  >
                    <RotateCcw className="h-4 w-4 mr-1" /> مرتجع
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => changeStatus("cancelled")}
                    disabled={!deliveryId || status === "cancelled"}
                    className="col-span-2 bg-muted text-muted-foreground"
                  >
                    <X className="h-4 w-4 mr-1" /> إلغاء
                  </Button>
                  <Button
                    variant="ghost"
                    className="col-span-2 text-destructive"
                    onClick={() => {
                      if (cart.length && confirm("مسح الكل؟")) resetForm();
                    }}
                  >
                    <Trash2 className="h-4 w-4 mr-1" /> مسح الإذن
                  </Button>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">أذون محفوظة</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  <div className="flex gap-2 mb-2">
                    <Select value={filterStatus} onValueChange={setFilterStatus}>
                      <SelectTrigger className="w-40">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">الكل</SelectItem>
                        {DELIVERY_STATUSES.map((s) => (
                          <SelectItem key={s.value} value={s.value}>
                            {s.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button variant="outline" size="sm" onClick={loadDeliveryNotes}>
                      <RefreshCw className="h-4 w-4 mr-1" /> تحديث
                    </Button>
                  </div>
                  <div className="max-h-64 overflow-y-auto space-y-1">
                    {filteredNotes.length === 0 ? (
                      <p className="text-center text-muted-foreground py-4">لا توجد أذون</p>
                    ) : (
                      filteredNotes.map((dn) => (
                        <Button
                          key={dn.id}
                          variant="outline"
                          className="w-full justify-start gap-3 text-start p-2"
                          onClick={() => {
                            /* load */
                          }}
                        >
                          <div className="flex-1 text-start">
                            <div className="font-medium text-sm">
                              #${dn.number} - ${dn.customer_name}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              ${dn.total_qty} صنف • $
                              {new Date(dn.created_at).toLocaleString("ar-SA")}
                            </div>
                          </div>
                          <Badge
                            className={
                              DELIVERY_STATUSES.find((s) => s.value === dn.status)?.color ||
                              "bg-muted text-muted-foreground"
                            }
                          >
                            {DELIVERY_STATUSES.find((s) => s.value === dn.status)?.label ||
                              dn.status}
                          </Badge>
                        </Button>
                      ))
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </main>
      </div>

      <Dialog open={showCustomerDialog} onOpenChange={setShowCustomerDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>اختر عميل</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 p-4">
            <Input
              placeholder="اسم العميل أو هاتفه أو كوده…"
              value={customerSearch}
              onChange={(e) => setCustomerSearch(e.target.value)}
              autoFocus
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
                <User className="h-4 w-4 mr-2" /> نقدي
              </Button>
              {searchPeople(customers, customerSearch).map((c) => (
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
                      رصيد: {formatNumber(c.balance_yer || 0)}
                    </div>
                  </div>
                </Button>
              ))}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showInvoiceSearch} onOpenChange={setShowInvoiceSearch}>
        <DialogContent className="max-w-3xl max-h-[80vh]">
          <DialogHeader>
            <DialogTitle>اختر من فاتورة (${selectedCustomer?.name})</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 p-4">
            <Input
              placeholder="بحث في الفواتير..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              autoFocus
            />
            <div className="max-h-96 overflow-y-auto space-y-2">
              {filteredInvoices.map((inv) => (
                <Button
                  key={inv.id}
                  variant="outline"
                  className="w-full justify-start gap-3 text-start p-3"
                  onClick={() => {
                    setSelectedInvoice(inv);
                    setShowInvoiceSearch(false);
                  }}
                >
                  <div className="flex-1 text-start">
                    <div className="font-medium">
                      فاتورة #${inv.number} - ${formatNumber(inv.total_yer || 0)}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      ${new Date(inv.created_at).toLocaleString("ar-SA")} • $
                      {inv.items?.length || 0} صنف
                    </div>
                  </div>
                  <TruckIcon className="h-5 w-5 text-success" />
                </Button>
              ))}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showProductSearch} onOpenChange={setShowProductSearch}>
        <DialogContent className="max-w-3xl max-h-[80vh]">
          <DialogHeader>
            <DialogTitle>إضافة صنف حر</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 p-4">
            <Input
              placeholder="بحث..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              autoFocus
            />
            <div className="max-h-96 overflow-y-auto grid gap-2 sm:grid-cols-2">
              {filteredProducts.slice(0, 100).map((p) => (
                <Button
                  key={p.id}
                  variant="outline"
                  className="w-full justify-start gap-3 text-start"
                  onClick={() => {
                    addToCart(p);
                    setShowProductSearch(false);
                  }}
                >
                  <div className="flex-1 text-start">
                    <div className="font-medium">{p.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {p.code} • ${p.price.toFixed(2)}
                    </div>
                  </div>
                  <Badge variant="secondary">{PRICE_TIER_LABELS.price}</Badge>
                </Button>
              ))}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
