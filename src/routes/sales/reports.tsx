import { readInvoicePages } from "@/lib/report-invoice-pages";
import { useState, useEffect, useMemo, useEffectEvent, useRef } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  Search,
  Plus,
  Trash2,
  Edit,
  Eye,
  UserPlus,
  Phone,
  Mail,
  MapPin,
  CreditCard,
  DollarSign,
  TrendingUp,
  TrendingDown,
  Activity,
  MoreHorizontal,
  Filter,
  Download,
  Upload,
  ChevronLeft,
  ChevronRight,
  Loader2,
  X,
  Check,
  AlertTriangle,
  Clock,
  History,
  BarChart3,
  PieChart,
  FileText,
  Calendar,
  Users,
  Package,
  ShoppingCart,
  Receipt,
  ArrowUpRight,
  ArrowDownRight,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/lib/use-auth";
import { useInventory } from "@/hooks/use-inventory";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { formatNumber as formatRequiredNumber } from "@/lib/arabic";

function formatNumber(value: number | null | undefined): string {
  return formatRequiredNumber(value ?? 0);
}

type DailyRow = {
  date: string;
  invoices: number;
  qty: number;
  sales: number;
  discount: number;
  tax: number;
  net: number;
};
type ProductRow = {
  product_id: string;
  name: string;
  qty: number;
  sales: number;
  avg_price: number;
};
type CustomerRow = {
  customer_id: string;
  name: string;
  invoices: number;
  qty: number;
  sales: number;
};
type RepRow = { rep_id: string; name: string; invoices: number; qty: number; sales: number };
type WarehouseRow = {
  warehouse_id: string;
  name: string;
  invoices: number;
  qty: number;
  sales: number;
};
type CategoryRow = { category: string; qty: number; sales: number };
type ReportRow = {
  label?: string;
  value?: string | number;
  date?: string | null;
  invoices?: number;
  qty?: number;
  sales?: number;
  discount?: number;
  tax?: number;
  net?: number;
  product_id?: string;
  name?: string;
  customer_id?: string;
  customer?: string | null;
  rep_id?: string;
  rep?: string;
  warehouse_id?: string;
  warehouse?: string;
  category?: string;
  number?: number | null;
  items?: number;
  subtotal?: number | null;
  total?: number | null;
  avg_price?: number;
};

export const Route = createFileRoute("/sales/reports")({
  head: () => ({
    meta: [
      { title: "تقارير المبيعات | نظام المخزون الذكي" },
      { name: "description", content: "تقارير وتحليلات المبيعات الشاملة" },

      { property: "og:title", content: "تقارير المبيعات | نظام المخزون الذكي" },
      { property: "og:description", content: "تقارير وتحليلات المبيعات الشاملة" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SalesReportsPage,
});

type SalesInvoice = Tables<"sales_invoices"> & { items?: Tables<"sales_items">[] };
type SalesRep = Tables<"sales_representatives">;
type Warehouse = Tables<"warehouses">;
type Customer = Tables<"customers">;
type Product = Tables<"products">;

const REPORT_TYPES = [
  { value: "summary", label: "ملخص المبيعات", icon: BarChart3 },
  { value: "by_product", label: "مبيعات حسب الصنف", icon: Package },
  { value: "by_customer", label: "مبيعات حسب العميل", icon: Users },
  { value: "by_rep", label: "مبيعات حسب المندوب", icon: UserPlus },
  { value: "by_warehouse", label: "مبيعات حسب المستودع", icon: Receipt },
  { value: "by_category", label: "مبيعات حسب الفئة", icon: ShoppingCart },
  { value: "daily", label: "تقرير يومي", icon: Calendar },
  { value: "invoices", label: "قائمة الفواتير", icon: FileText },
] as const;

function SalesReportsPage() {
  const { session } = useAuth();
  const { products, categoryName } = useInventory();
  const [reportType, setReportType] = useState<
    | "summary"
    | "by_product"
    | "by_customer"
    | "by_rep"
    | "by_warehouse"
    | "by_category"
    | "daily"
    | "invoices"
  >("summary");
  const [dateFrom, setDateFrom] = useState(
    new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
  );
  const [dateTo, setDateTo] = useState(new Date().toISOString().slice(0, 10));
  const [selectedRep, setSelectedRep] = useState<string>("");
  const [selectedWarehouse, setSelectedWarehouse] = useState<string>("");
  const [selectedCustomer, setSelectedCustomer] = useState<string>("");
  const [reps, setReps] = useState<SalesRep[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [customers, setCustomers] = useState<Pick<Customer, "id" | "name">[]>([]);
  const [loading, setLoading] = useState(false);
  const [reportError, setReportError] = useState("");
  const reportRequest = useRef<AbortController | null>(null);
  const [data, setData] = useState<ReportRow[]>([]);
  const [summary, setSummary] = useState({
    totalInvoices: 0,
    totalQty: 0,
    totalSales: 0,
    totalDiscount: 0,
    totalTax: 0,
    totalNet: 0,
    avgInvoice: 0,
    topProduct: "",
    topCustomer: "",
    topRep: "",
  });

  useEffect(() => {
    Promise.all([
      supabase.from("sales_representatives").select("*").eq("active", true).order("name"),
      supabase.from("warehouses").select("*").order("name"),
      supabase.from("customers").select("id,name").eq("active", true).order("name").limit(200),
    ]).then(([r, w, c]) => {
      setReps(r.data ?? []);
      setWarehouses(w.data ?? []);
      setCustomers(c.data ?? []);
    });
  }, []);

  async function runReport() {
    reportRequest.current?.abort();
    const request = new AbortController();
    reportRequest.current = request;
    setLoading(true);
    setReportError("");
    try {
      const invoices = await readInvoicePages((from, to) => {
        let query = supabase
          .from("sales_invoices")
          .select(
            "id, number, invoice_date, created_at, customer_id, customer_name, sales_rep_id, warehouse_id, subtotal_yer, discount_yer, tax_yer, total_yer, sales_items(product_id, quantity, total_yer, unit_price_yer)",
            from === 0 ? { count: "exact" } : undefined,
          )
          .gte("invoice_date", dateFrom)
          .lte("invoice_date", dateTo)
          .eq("status", "posted");

        if (selectedRep) query = query.eq("sales_rep_id", selectedRep);
        if (selectedWarehouse) query = query.eq("warehouse_id", selectedWarehouse);
        if (selectedCustomer) query = query.eq("customer_id", selectedCustomer);

        return query
          .order("invoice_date", { ascending: false })
          .order("id")
          .range(from, to)
          .abortSignal(request.signal);
      });
      if (request.signal.aborted) return;

      let result: ReportRow[] = [];
      const totals = { invoices: 0, qty: 0, sales: 0, discount: 0, tax: 0, net: 0 };

      if (reportType === "summary" || reportType === "daily") {
        const dailyMap = new Map<string, DailyRow>();
        for (const inv of invoices || []) {
          const date = inv.invoice_date ?? inv.created_at.slice(0, 10);
          if (!dailyMap.has(date))
            dailyMap.set(date, {
              date,
              invoices: 0,
              qty: 0,
              sales: 0,
              discount: 0,
              tax: 0,
              net: 0,
            });
          const day = dailyMap.get(date)!;
          day.invoices++;
          totals.invoices++;
          for (const item of inv.sales_items || []) {
            day.qty += item.quantity;
            day.sales += item.total_yer || item.quantity * item.unit_price_yer;
            totals.qty += item.quantity;
            totals.sales += item.total_yer || item.quantity * item.unit_price_yer;
          }
          day.discount += inv.discount_yer || 0;
          day.tax += inv.tax_yer || 0;
          day.net += inv.total_yer || 0;
          totals.discount += inv.discount_yer || 0;
          totals.tax += inv.tax_yer || 0;
          totals.net += inv.total_yer || 0;
        }
        if (reportType === "summary") {
          result = [
            { label: "إجمالي الفواتير", value: totals.invoices },
            { label: "إجمالي الكمية", value: totals.qty },
            { label: "إجمالي المبيعات", value: totals.sales },
            { label: "إجمالي الخصم", value: totals.discount },
            { label: "إجمالي الضريبة", value: totals.tax },
            { label: "صافي المبيعات", value: totals.net },
          ];
        } else {
          result = Array.from(dailyMap.values()).sort((a, b) => b.date.localeCompare(a.date));
        }
      } else if (reportType === "by_product") {
        const prodMap = new Map<string, ProductRow>();
        for (const inv of invoices || []) {
          for (const item of inv.sales_items || []) {
            const key = item.product_id;
            if (!prodMap.has(key))
              prodMap.set(key, { product_id: key, name: "", qty: 0, sales: 0, avg_price: 0 });
            const p = prodMap.get(key)!;
            p.qty += item.quantity;
            p.sales += item.total_yer || item.quantity * item.unit_price_yer;
          }
        }
        const prodIds = Array.from(prodMap.keys());
        if (prodIds.length) {
          const { data: visible } = await supabase.rpc("visible_products");
          const prods = (
            (visible ?? []) as unknown as { id: string; name?: string; code?: string }[]
          ).filter((p) => prodMap.has(p.id));
          for (const p of prods) prodMap.get(p.id)!.name = `${p.name ?? ""} (${p.code ?? ""})`;
        }
        result = Array.from(prodMap.values()).sort((a, b) => b.sales - a.sales);
      } else if (reportType === "by_customer") {
        const custMap = new Map<string, CustomerRow>();
        for (const inv of invoices || []) {
          const key = inv.customer_id || "cash";
          if (!custMap.has(key))
            custMap.set(key, {
              customer_id: key,
              name: inv.customer_name || "نقدي",
              invoices: 0,
              qty: 0,
              sales: 0,
            });
          const c = custMap.get(key)!;
          c.invoices++;
          for (const item of inv.sales_items || []) {
            c.qty += item.quantity;
            c.sales += item.total_yer || item.quantity * item.unit_price_yer;
          }
        }
        result = Array.from(custMap.values()).sort((a, b) => b.sales - a.sales);
      } else if (reportType === "by_rep") {
        const repMap = new Map<string, RepRow>();
        for (const inv of invoices || []) {
          const key = inv.sales_rep_id || "none";
          const rep = reps.find((r) => r.id === key);
          if (!repMap.has(key))
            repMap.set(key, {
              rep_id: key,
              name: rep?.name || "بدون مندوب",
              invoices: 0,
              qty: 0,
              sales: 0,
            });
          const r = repMap.get(key)!;
          r.invoices++;
          for (const item of inv.sales_items || []) {
            r.qty += item.quantity;
            r.sales += item.total_yer || item.quantity * item.unit_price_yer;
          }
        }
        result = Array.from(repMap.values()).sort((a, b) => b.sales - a.sales);
      } else if (reportType === "by_warehouse") {
        const whMap = new Map<string, WarehouseRow>();
        for (const inv of invoices || []) {
          const key = inv.warehouse_id;
          const wh = warehouses.find((w) => w.id === key);
          if (!whMap.has(key))
            whMap.set(key, {
              warehouse_id: key,
              name: wh?.name || "غير محدد",
              invoices: 0,
              qty: 0,
              sales: 0,
            });
          const w = whMap.get(key)!;
          w.invoices++;
          for (const item of inv.sales_items || []) {
            w.qty += item.quantity;
            w.sales += item.total_yer || item.quantity * item.unit_price_yer;
          }
        }
        result = Array.from(whMap.values()).sort((a, b) => b.sales - a.sales);
      } else if (reportType === "by_category") {
        const catMap = new Map<string, CategoryRow>();
        const categoryByProduct = new Map(
          products.map((product) => [product.id, product.category_id]),
        );
        for (const inv of invoices || []) {
          for (const item of inv.sales_items || []) {
            const cat = categoryName(categoryByProduct.get(item.product_id) ?? null) || "غير مصنف";
            if (!catMap.has(cat)) catMap.set(cat, { category: cat, qty: 0, sales: 0 });
            const c = catMap.get(cat)!;
            c.qty += item.quantity;
            c.sales += item.total_yer || item.quantity * item.unit_price_yer;
          }
        }
        result = Array.from(catMap.values()).sort((a, b) => b.sales - a.sales);
      } else if (reportType === "invoices") {
        result = (invoices || []).map((inv) => ({
          number: inv.number,
          date: inv.invoice_date,
          customer: inv.customer_name,
          rep: reps.find((r) => r.id === inv.sales_rep_id)?.name || "-",
          warehouse: warehouses.find((w) => w.id === inv.warehouse_id)?.name || "-",
          items: inv.sales_items?.length || 0,
          subtotal: inv.subtotal_yer,
          discount: inv.discount_yer,
          tax: inv.tax_yer,
          total: inv.total_yer,
        }));
      }

      if (request.signal.aborted) return;
      setData(result);
      setSummary({
        totalInvoices: totals.invoices || invoices?.length || 0,
        totalQty: totals.qty,
        totalSales: totals.sales,
        totalDiscount: totals.discount,
        totalTax: totals.tax,
        totalNet: totals.net,
        avgInvoice: totals.invoices ? totals.net / totals.invoices : 0,
        topProduct: result[0]?.name || "",
        topCustomer: result[0]?.name || "",
        topRep: result[0]?.name || "",
      });
    } catch (e: unknown) {
      if (!request.signal.aborted) {
        setData([]);
        setReportError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }

  const runReportEvent = useEffectEvent(runReport);
  useEffect(() => {
    runReportEvent();
    return () => reportRequest.current?.abort();
  }, [reportType, dateFrom, dateTo, selectedRep, selectedWarehouse, selectedCustomer]);

  const config = REPORT_TYPES.find((r) => r.value === reportType) || REPORT_TYPES[0];

  function printReport() {
    if (loading || reportError) return;
    const win = window.open("", "_blank", "width=1000,height=800");
    if (!win) return;
    let columns = "";
    let rows = "";
    if (reportType === "summary") {
      columns = "<th>المؤشر</th><th>القيمة</th>";
      rows = data
        .map(
          (d) =>
            `<tr><td>${d.label}</td><td>${typeof d.value === "number" ? formatNumber(d.value) : d.value}</td></tr>`,
        )
        .join("");
    } else if (reportType === "daily") {
      columns =
        "<th>التاريخ</th><th>فواتير</th><th>كمية</th><th>مبيعات</th><th>خصم</th><th>ضريبة</th><th>صافي</th>";
      rows = data
        .map(
          (d) =>
            `<tr><td>${d.date}</td><td>${d.invoices}</td><td>${d.qty}</td><td>${formatNumber(d.sales)}</td><td>${formatNumber(d.discount)}</td><td>${formatNumber(d.tax)}</td><td>${formatNumber(d.net)}</td></tr>`,
        )
        .join("");
    } else if (reportType === "by_product") {
      columns = "<th>#</th><th>الصنف</th><th>الكمية</th><th>المبيعات</th>";
      rows = data
        .map(
          (d, i) =>
            `<tr><td>${i + 1}</td><td>${d.name}</td><td>${d.qty}</td><td>${formatNumber(d.sales)}</td></tr>`,
        )
        .join("");
    } else if (reportType === "by_customer") {
      columns = "<th>#</th><th>العميل</th><th>فواتير</th><th>كمية</th><th>المبيعات</th>";
      rows = data
        .map(
          (d, i) =>
            `<tr><td>${i + 1}</td><td>${d.name}</td><td>${d.invoices}</td><td>${d.qty}</td><td>${formatNumber(d.sales)}</td></tr>`,
        )
        .join("");
    } else if (reportType === "by_rep") {
      columns = "<th>#</th><th>المندوب</th><th>فواتير</th><th>كمية</th><th>المبيعات</th>";
      rows = data
        .map(
          (d, i) =>
            `<tr><td>${i + 1}</td><td>${d.name}</td><td>${d.invoices}</td><td>${d.qty}</td><td>${formatNumber(d.sales)}</td></tr>`,
        )
        .join("");
    } else if (reportType === "by_warehouse") {
      columns = "<th>#</th><th>المستودع</th><th>فواتير</th><th>كمية</th><th>المبيعات</th>";
      rows = data
        .map(
          (d, i) =>
            `<tr><td>${i + 1}</td><td>${d.name}</td><td>${d.invoices}</td><td>${d.qty}</td><td>${formatNumber(d.sales)}</td></tr>`,
        )
        .join("");
    } else if (reportType === "by_category") {
      columns = "<th>#</th><th>الفئة</th><th>الكمية</th><th>المبيعات</th>";
      rows = data
        .map(
          (d, i) =>
            `<tr><td>${i + 1}</td><td>${d.category}</td><td>${d.qty}</td><td>${formatNumber(d.sales)}</td></tr>`,
        )
        .join("");
    } else if (reportType === "invoices") {
      columns =
        "<th>#</th><th>الرقم</th><th>التاريخ</th><th>العميل</th><th>المندوب</th><th>المستودع</th><th>أصناف</th><th>المجموع</th><th>خصم</th><th>ضريبة</th><th>الإجمالي</th>";
      rows = data
        .map(
          (d, i) =>
            `<tr><td>${i + 1}</td><td>#${d.number}</td><td>${d.date}</td><td>${d.customer}</td><td>${d.rep}</td><td>${d.warehouse}</td><td>${d.items}</td><td>${formatNumber(d.subtotal)}</td><td>${formatNumber(d.discount)}</td><td>${formatNumber(d.tax)}</td><td>${formatNumber(d.total)}</td></tr>`,
        )
        .join("");
    }

    win.document.write(`
      <html dir="rtl"><head><meta charset="UTF-8"><style>
        body{font-family:Arial,sans-serif;font-size:11px;padding:15px;margin:0}
        .header{display:flex;justify-content:space-between;margin-bottom:20px}
        .title{font-size:20px;font-weight:bold;color:#1a1a2e}
        .info{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:20px;font-size:10px}
        table{width:100%;border-collapse:collapse;margin-bottom:20px}
        th,td{border:1px solid #ddd;padding:4px;text-align:right} th{background:#f3f4f6;font-size:10px}
        .totals{font-weight:bold;background:#f9fafb}
        @media print{body{padding:0}button{display:none}.no-print{display:none}}
      </style></head><body onload="window.print()">
        <div class="header"><div><div class="title">${config.label}</div><div>${dateFrom} إلى ${dateTo}</div></div><div style="text-align:left">${new Date().toLocaleString("ar-SA")}</div></div>
        <div class="info">
          <div><b>فواتير:</b> ${summary.totalInvoices}</div>
          <div><b>كمية:</b> ${summary.totalQty}</div>
          <div><b>مبيعات:</b> ${formatNumber(summary.totalSales)}</div>
          <div><b>خصم:</b> ${formatNumber(summary.totalDiscount)}</div>
          <div><b>ضريبة:</b> ${formatNumber(summary.totalTax)}</div>
          <div><b>صافي:</b> ${formatNumber(summary.totalNet)}</div>
        </div>
        <table><thead><tr>${columns}</tr></thead><tbody>${rows}</tbody></table>
        ${reportType !== "summary" ? `<table class="totals"><tr><td>الإجماليات</td><td>${summary.totalInvoices}</td><td>${summary.totalQty}</td><td>${formatNumber(summary.totalSales)}</td><td>${formatNumber(summary.totalDiscount)}</td><td>${formatNumber(summary.totalTax)}</td><td>${formatNumber(summary.totalNet)}</td></tr></table>` : ""}
        <script>window.onload=()=>{window.print()}</script></body></html>
    `);
    win.document.close();
  }

  return (
    <AppShell>
      <div className="h-full flex flex-col">
        <header className="sticky top-0 z-10 bg-card border-b p-4 flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-4">
            <h1 className="font-bold text-2xl">تقارير المبيعات</h1>
            <Badge variant="secondary">{config.label}</Badge>
          </div>
          <div className="flex-1" />
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={runReport} disabled={loading}>
              <Loader2 className={cn("h-4 w-4 mr-1", loading && "animate-spin")} /> تحديث
            </Button>
            <Button variant="outline" onClick={printReport} disabled={loading || !!reportError}>
              <FileText className="h-4 w-4 mr-1" /> طباعة
            </Button>
            <Button
              className="bg-primary text-primary-foreground"
              onClick={runReport}
              disabled={loading}
            >
              <BarChart3 className="h-4 w-4 mr-1" /> تشغيل التقرير
            </Button>
          </div>
        </header>

        <main className="flex-1 overflow-auto p-4">
          {/* Filters */}
          <Card className="mb-4">
            <CardContent className="p-4">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-4 items-end">
                <div className="lg:col-span-2">
                  <Label>نوع التقرير</Label>
                  <Select
                    value={reportType}
                    onValueChange={(value) => {
                      const report = REPORT_TYPES.find((item) => item.value === value);
                      if (report) setReportType(report.value);
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {REPORT_TYPES.map((r) => (
                        <SelectItem key={r.value} value={r.value}>
                          <r.icon className="h-4 w-4 mr-2" />
                          {r.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>من تاريخ</Label>
                  <Input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                  />
                </div>
                <div>
                  <Label>إلى تاريخ</Label>
                  <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
                </div>
                <div>
                  <Label>المندوب</Label>
                  <Select value={selectedRep} onValueChange={setSelectedRep}>
                    <SelectTrigger>
                      <SelectValue placeholder="الكل" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">الكل</SelectItem>
                      {reps.map((r) => (
                        <SelectItem key={r.id} value={r.id}>
                          {r.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>المستودع</Label>
                  <Select value={selectedWarehouse} onValueChange={setSelectedWarehouse}>
                    <SelectTrigger>
                      <SelectValue placeholder="الكل" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">الكل</SelectItem>
                      {warehouses.map((w) => (
                        <SelectItem key={w.id} value={w.id}>
                          {w.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>العميل</Label>
                  <Select value={selectedCustomer} onValueChange={setSelectedCustomer}>
                    <SelectTrigger>
                      <SelectValue placeholder="الكل" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">الكل</SelectItem>
                      {customers.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Summary Cards */}
          <div
            className={
              loading || reportError
                ? "hidden"
                : "grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-4 mb-4"
            }
          >
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">فواتير</p>
                    <p className="text-2xl font-bold">{summary.totalInvoices}</p>
                  </div>
                  <FileText className="h-8 w-8 text-blue-600" />
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">الكمية</p>
                    <p className="text-2xl font-bold">{summary.totalQty}</p>
                  </div>
                  <Package className="h-8 w-8 text-green-600" />
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">إجمالي المبيعات</p>
                    <p className="text-2xl font-bold text-blue-600">
                      {formatNumber(summary.totalSales)}
                    </p>
                  </div>
                  <TrendingUp className="h-8 w-8 text-blue-600" />
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">الخصم</p>
                    <p className="text-2xl font-bold text-red-600">
                      {formatNumber(summary.totalDiscount)}
                    </p>
                  </div>
                  <ArrowDownRight className="h-8 w-8 text-red-600" />
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">الضريبة</p>
                    <p className="text-2xl font-bold text-orange-600">
                      {formatNumber(summary.totalTax)}
                    </p>
                  </div>
                  <Receipt className="h-8 w-8 text-orange-600" />
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">صافي المبيعات</p>
                    <p className="text-2xl font-bold text-green-600">
                      {formatNumber(summary.totalNet)}
                    </p>
                  </div>
                  <DollarSign className="h-8 w-8 text-green-600" />
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">متوسط الفاتورة</p>
                    <p className="text-2xl font-bold">{formatNumber(summary.avgInvoice)}</p>
                  </div>
                  <BarChart3 className="h-8 w-8 text-purple-600" />
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Data Table */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between">
                نتائج التقرير ({data.length} سجل)
                <config.icon className="h-5 w-5" />
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                {loading ? (
                  <div className="flex justify-center py-12">
                    <Loader2 className="h-10 w-10 animate-spin" />
                  </div>
                ) : reportError ? (
                  <p role="alert" className="p-4 text-destructive">
                    {reportError}
                  </p>
                ) : data.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground">
                    لا توجد بيانات للعرض
                  </div>
                ) : reportType === "summary" ? (
                  <Table>
                    <TableBody>
                      {data.map((d, i) => (
                        <TableRow key={i}>
                          <TableCell className="font-medium">{d.label}</TableCell>
                          <TableCell className="font-bold text-primary">
                            {typeof d.value === "number" ? formatNumber(d.value) : d.value}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : reportType === "daily" ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>التاريخ</TableHead>
                        <TableHead>فواتير</TableHead>
                        <TableHead>كمية</TableHead>
                        <TableHead>المبيعات</TableHead>
                        <TableHead>الخصم</TableHead>
                        <TableHead>الضريبة</TableHead>
                        <TableHead>الصافي</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.map((d) => (
                        <TableRow key={d.date ?? ""}>
                          <TableCell>{d.date}</TableCell>
                          <TableCell>{d.invoices}</TableCell>
                          <TableCell>{d.qty}</TableCell>
                          <TableCell>{formatNumber(d.sales)}</TableCell>
                          <TableCell className="text-red-600">{formatNumber(d.discount)}</TableCell>
                          <TableCell className="text-orange-600">{formatNumber(d.tax)}</TableCell>
                          <TableCell className="font-bold text-green-600">
                            {formatNumber(d.net)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                    <TableFooter>
                      <TableRow>
                        <TableCell className="font-bold">الإجمالي</TableCell>
                        <TableCell className="font-bold">{summary.totalInvoices}</TableCell>
                        <TableCell className="font-bold">{summary.totalQty}</TableCell>
                        <TableCell className="font-bold text-blue-600">
                          {formatNumber(summary.totalSales)}
                        </TableCell>
                        <TableCell className="font-bold text-red-600">
                          {formatNumber(summary.totalDiscount)}
                        </TableCell>
                        <TableCell className="font-bold text-orange-600">
                          {formatNumber(summary.totalTax)}
                        </TableCell>
                        <TableCell className="font-bold text-green-600">
                          {formatNumber(summary.totalNet)}
                        </TableCell>
                      </TableRow>
                    </TableFooter>
                  </Table>
                ) : reportType === "by_product" ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10">#</TableHead>
                        <TableHead>الصنف</TableHead>
                        <TableHead className="w-24">الكمية</TableHead>
                        <TableHead className="w-36">المبيعات</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.slice(0, 100).map((d, i) => (
                        <TableRow key={d.product_id ?? ""}>
                          <TableCell className="font-medium">{i + 1}</TableCell>
                          <TableCell>{d.name}</TableCell>
                          <TableCell>{d.qty}</TableCell>
                          <TableCell className="font-bold text-blue-600">
                            {formatNumber(d.sales)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                    <TableFooter>
                      <TableRow>
                        <TableCell colSpan={2} className="font-bold">
                          الإجمالي
                        </TableCell>
                        <TableCell className="font-bold">{summary.totalQty}</TableCell>
                        <TableCell className="font-bold text-blue-600">
                          {formatNumber(summary.totalSales)}
                        </TableCell>
                      </TableRow>
                    </TableFooter>
                  </Table>
                ) : reportType === "by_customer" ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10">#</TableHead>
                        <TableHead>العميل</TableHead>
                        <TableHead className="w-24">فواتير</TableHead>
                        <TableHead className="w-24">الكمية</TableHead>
                        <TableHead className="w-36">المبيعات</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.slice(0, 100).map((d, i) => (
                        <TableRow key={d.customer_id ?? ""}>
                          <TableCell className="font-medium">{i + 1}</TableCell>
                          <TableCell>{d.name}</TableCell>
                          <TableCell>{d.invoices}</TableCell>
                          <TableCell>{d.qty}</TableCell>
                          <TableCell className="font-bold text-blue-600">
                            {formatNumber(d.sales)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                    <TableFooter>
                      <TableRow>
                        <TableCell colSpan={2} className="font-bold">
                          الإجمالي
                        </TableCell>
                        <TableCell className="font-bold">{summary.totalInvoices}</TableCell>
                        <TableCell className="font-bold">{summary.totalQty}</TableCell>
                        <TableCell className="font-bold text-blue-600">
                          {formatNumber(summary.totalSales)}
                        </TableCell>
                      </TableRow>
                    </TableFooter>
                  </Table>
                ) : reportType === "by_rep" ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10">#</TableHead>
                        <TableHead>المندوب</TableHead>
                        <TableHead className="w-24">فواتير</TableHead>
                        <TableHead className="w-24">الكمية</TableHead>
                        <TableHead className="w-36">المبيعات</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.map((d, i) => (
                        <TableRow key={d.rep_id ?? ""}>
                          <TableCell className="font-medium">{i + 1}</TableCell>
                          <TableCell>{d.name}</TableCell>
                          <TableCell>{d.invoices}</TableCell>
                          <TableCell>{d.qty}</TableCell>
                          <TableCell className="font-bold text-blue-600">
                            {formatNumber(d.sales)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                    <TableFooter>
                      <TableRow>
                        <TableCell colSpan={2} className="font-bold">
                          الإجمالي
                        </TableCell>
                        <TableCell className="font-bold">{summary.totalInvoices}</TableCell>
                        <TableCell className="font-bold">{summary.totalQty}</TableCell>
                        <TableCell className="font-bold text-blue-600">
                          {formatNumber(summary.totalSales)}
                        </TableCell>
                      </TableRow>
                    </TableFooter>
                  </Table>
                ) : reportType === "by_warehouse" ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10">#</TableHead>
                        <TableHead>المستودع</TableHead>
                        <TableHead className="w-24">فواتير</TableHead>
                        <TableHead className="w-24">الكمية</TableHead>
                        <TableHead className="w-36">المبيعات</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.map((d, i) => (
                        <TableRow key={d.warehouse_id ?? ""}>
                          <TableCell className="font-medium">{i + 1}</TableCell>
                          <TableCell>{d.name}</TableCell>
                          <TableCell>{d.invoices}</TableCell>
                          <TableCell>{d.qty}</TableCell>
                          <TableCell className="font-bold text-blue-600">
                            {formatNumber(d.sales)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                    <TableFooter>
                      <TableRow>
                        <TableCell colSpan={2} className="font-bold">
                          الإجمالي
                        </TableCell>
                        <TableCell className="font-bold">{summary.totalInvoices}</TableCell>
                        <TableCell className="font-bold">{summary.totalQty}</TableCell>
                        <TableCell className="font-bold text-blue-600">
                          {formatNumber(summary.totalSales)}
                        </TableCell>
                      </TableRow>
                    </TableFooter>
                  </Table>
                ) : reportType === "by_category" ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10">#</TableHead>
                        <TableHead>الفئة</TableHead>
                        <TableHead className="w-24">الكمية</TableHead>
                        <TableHead className="w-36">المبيعات</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.map((d, i) => (
                        <TableRow key={d.category ?? ""}>
                          <TableCell className="font-medium">{i + 1}</TableCell>
                          <TableCell>{d.category}</TableCell>
                          <TableCell>{d.qty}</TableCell>
                          <TableCell className="font-bold text-blue-600">
                            {formatNumber(d.sales)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                    <TableFooter>
                      <TableRow>
                        <TableCell colSpan={2} className="font-bold">
                          الإجمالي
                        </TableCell>
                        <TableCell className="font-bold">{summary.totalQty}</TableCell>
                        <TableCell className="font-bold text-blue-600">
                          {formatNumber(summary.totalSales)}
                        </TableCell>
                      </TableRow>
                    </TableFooter>
                  </Table>
                ) : reportType === "invoices" ? (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10">#</TableHead>
                        <TableHead>الرقم</TableHead>
                        <TableHead className="w-24">التاريخ</TableHead>
                        <TableHead>العميل</TableHead>
                        <TableHead>المندوب</TableHead>
                        <TableHead>المستودع</TableHead>
                        <TableHead className="w-16">أصناف</TableHead>
                        <TableHead className="w-32">المجموع</TableHead>
                        <TableHead className="w-28">خصم</TableHead>
                        <TableHead className="w-28">ضريبة</TableHead>
                        <TableHead className="w-32">الإجمالي</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.slice(0, 200).map((d, i) => (
                        <TableRow key={d.number ?? ""}>
                          <TableCell className="font-medium">{i + 1}</TableCell>
                          <TableCell>#${d.number}</TableCell>
                          <TableCell>{d.date}</TableCell>
                          <TableCell>{d.customer}</TableCell>
                          <TableCell>{d.rep}</TableCell>
                          <TableCell>{d.warehouse}</TableCell>
                          <TableCell className="text-center">{d.items}</TableCell>
                          <TableCell>{formatNumber(d.subtotal)}</TableCell>
                          <TableCell className="text-red-600">{formatNumber(d.discount)}</TableCell>
                          <TableCell className="text-orange-600">{formatNumber(d.tax)}</TableCell>
                          <TableCell className="font-bold">{formatNumber(d.total)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                    <TableFooter>
                      <TableRow>
                        <TableCell colSpan={7} className="font-bold text-right">
                          الإجمالي
                        </TableCell>
                        <TableCell className="font-bold">
                          {formatNumber(summary.totalSales + summary.totalDiscount)}
                        </TableCell>
                        <TableCell className="font-bold text-red-600">
                          {formatNumber(summary.totalDiscount)}
                        </TableCell>
                        <TableCell className="font-bold text-orange-600">
                          {formatNumber(summary.totalTax)}
                        </TableCell>
                        <TableCell className="font-bold text-green-600">
                          {formatNumber(summary.totalNet)}
                        </TableCell>
                      </TableRow>
                    </TableFooter>
                  </Table>
                ) : null}
              </div>
            </CardContent>
          </Card>
        </main>
      </div>
    </AppShell>
  );
}
