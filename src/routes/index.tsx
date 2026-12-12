import { searchRows } from "@/lib/arabic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Boxes,
  ClipboardCheck,
  ArrowLeftRight,
  Truck,
  Search,
  AlertTriangle,
  Warehouse,
  Package,
  ShoppingCart,
  FileText,
  Receipt,
  Users,
  Tags,
  Bell,
  Move,
  Wallet,
  CreditCard,
  RotateCcw,
  Settings,
  TrendingUp,
  ShoppingBag,
  ClipboardList,
  RefreshCw,
  Database,
  Zap,
  ArrowUpLeft,
  BookOpen,
  Scale,
  Landmark,
  ListTree,
  FileSearch,
  ChartNoAxesCombined,
  Barcode,
  X,
  type LucideIcon,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useInventory } from "@/hooks/use-inventory";
import { useAuth } from "@/lib/use-auth";
import { useHomeShortcuts } from "@/hooks/use-home-shortcuts";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import {
  availableDashboardShortcuts,
  resolveSavedShortcuts,
  type DashboardShortcut,
} from "@/lib/dashboard-shortcuts";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "الرئيسية | نظام المخزون الذكي للمحاسبة والمبيعات" },
      {
        name: "description",
        content:
          "العمليات اليومية للمبيعات والمشتريات والمحاسبة والمخزون، مع الاختصارات ومتابعة الفواتير وتنبيهات التوريد.",
      },
      { property: "og:title", content: "الرئيسية | نظام المخزون الذكي للمحاسبة والمبيعات" },
      {
        property: "og:description",
        content: "مركز العمليات اليومية للمحاسبة والمبيعات وإدارة المخزون.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Dashboard,
});

const ICONS: Record<string, LucideIcon> = {
  Boxes,
  ClipboardCheck,
  ArrowLeftRight,
  Truck,
  Warehouse,
  Package,
  ShoppingCart,
  FileText,
  Receipt,
  Users,
  Tags,
  Bell,
  Move,
  Wallet,
  CreditCard,
  RotateCcw,
  Settings,
  TrendingUp,
  ShoppingBag,
  ClipboardList,
  Database,
  Zap,
  BookOpen,
  Scale,
  Landmark,
  ListTree,
  FileSearch,
  ChartNoAxesCombined,
  Barcode,
};
const GROUPS = [
  {
    id: "sales",
    label: "المبيعات والعملاء",
    icon: ShoppingCart,
    tone: "bg-secondary text-primary",
  },
  {
    id: "accounting",
    label: "المحاسبة والمالية",
    icon: Scale,
    tone: "bg-success-soft text-success",
  },
  { id: "inventory", label: "المخزون والمستودعات", icon: Boxes, tone: "bg-info-soft text-info" },
  {
    id: "purchases",
    label: "المشتريات والموردون",
    icon: Truck,
    tone: "bg-warning-soft text-warning-foreground",
  },
  {
    id: "tools",
    label: "التقارير والإدارة",
    icon: ChartNoAxesCombined,
    tone: "bg-secondary text-primary",
  },
] as const;
const PRIMARY_IDS = ["quick", "invoice", "purchases", "receipt", "payment", "journal"];
type RecentInvoice = Pick<
  Tables<"sales_invoices">,
  "id" | "number" | "customer_name" | "total_yer" | "status" | "created_at"
>;
const money = (value: number) =>
  value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Shortcut({ item, prominent = false }: { item: DashboardShortcut; prominent?: boolean }) {
  const Icon = ICONS[item.icon] ?? FileText;
  const group = GROUPS.find((group) => group.id === item.group);
  return (
    <Button
      asChild
      variant="outline"
      className={cn(
        "group h-full min-h-20 justify-start gap-3 px-4 py-4 text-start",
        prominent && "min-h-24 border-primary/20",
      )}
    >
      <Link to={item.to} search={{ view: "pos", voucher: undefined, q: undefined, ...item.search }}>
        <span
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-md",
            group?.tone,
          )}
        >
          <Icon className="size-5" />
        </span>
        <span className="min-w-0 flex-1 text-sm font-bold">{item.label}</span>
        <ArrowUpLeft className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
      </Link>
    </Button>
  );
}

function Dashboard() {
  const {
    products,
    warehouses,
    reorders,
    qty,
    loading: inventoryLoading,
    reload: reloadInventory,
  } = useInventory();
  const { canPage, canField, session, username } = useAuth();
  const { shortcuts: savedShortcuts, reload: reloadShortcuts } = useHomeShortcuts();
  const [query, setQuery] = useState("");
  const [activeGroup, setActiveGroup] = useState("all");
  const [recentInvoices, setRecentInvoices] = useState<RecentInvoice[]>([]);
  const [todaySales, setTodaySales] = useState<number | null>(null);
  const [salesLoading, setSalesLoading] = useState(true);
  const [salesError, setSalesError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const salesAllowed = canPage("sales");
  const inventoryAllowed = canPage("inventory");
  const canQuantity = canField("quantity");
  const low = products.filter(
    (p) => Number(p.reorder_level) > 0 && qty(p.id) <= Number(p.reorder_level),
  );
  const pending = reorders.filter((row) => row.status === "pending").length;

  const loadSales = useCallback(async () => {
    if (!session || !salesAllowed) {
      setSalesLoading(false);
      return;
    }
    setSalesLoading(true);
    const [salesResult, recentResult] = await Promise.all([
      supabase
        .from("sales_invoices")
        .select("total_yer,created_at")
        .eq("status", "posted")
        .gte("created_at", new Date().toISOString().split("T")[0]),
      supabase
        .from("sales_invoices")
        .select("id,number,customer_name,total_yer,status,created_at")
        .order("created_at", { ascending: false })
        .limit(10),
    ]);
    setSalesError(Boolean(salesResult.error || recentResult.error));
    setTodaySales(
      salesResult.error
        ? null
        : (salesResult.data ?? []).reduce((sum, row) => sum + Number(row.total_yer || 0), 0),
    );
    setRecentInvoices(recentResult.data ?? []);
    setSalesLoading(false);
  }, [session, salesAllowed]);
  useEffect(() => {
    void loadSales();
  }, [loadSales]);

  const shortcuts = useMemo(() => availableDashboardShortcuts(canPage), [canPage]);
  const favorites = useMemo(
    () => resolveSavedShortcuts(savedShortcuts, canPage),
    [savedShortcuts, canPage],
  );
  const primary = PRIMARY_IDS.flatMap((id) => {
    const item = shortcuts.find((item) => item.id === id);
    return item ? [item] : [];
  });
  const availableGroups = GROUPS.filter((group) =>
    shortcuts.some((item) => item.group === group.id),
  );
  const filtered = searchRows(
    shortcuts.filter((item) => activeGroup === "all" || item.group === activeGroup),
    query,
    (item) => [item.label, item.to],
  );
  async function refresh() {
    setRefreshing(true);
    try {
      await Promise.all([loadSales(), reloadInventory(), reloadShortcuts()]);
    } finally {
      setRefreshing(false);
    }
  }

  const metrics = [
    ...(salesAllowed
      ? [
          {
            label: "مبيعات اليوم",
            value: salesLoading ? "…" : todaySales === null ? "—" : money(todaySales),
            unit: "ر.ي · فواتير مرحّلة",
            icon: TrendingUp,
            tone: "bg-success-soft text-success",
          },
        ]
      : []),
    ...(inventoryAllowed
      ? [
          {
            label: "الأصناف المسجّلة",
            value: inventoryLoading ? "…" : products.length.toLocaleString("en-US"),
            unit: `${warehouses.length} مستودعات`,
            icon: Package,
            tone: "bg-secondary text-primary",
          },
          ...(canQuantity && canField("reorder_level")
            ? [
                {
                  label: "أصناف عند حد الطلب",
                  value: inventoryLoading ? "…" : low.length.toLocaleString("en-US"),
                  unit: "أصناف تحتاج متابعة",
                  icon: AlertTriangle,
                  tone: "bg-warning-soft text-warning-foreground",
                },
              ]
            : []),
        ]
      : []),
    ...(canPage("reorders")
      ? [
          {
            label: "طلبات توريد معلّقة",
            value: inventoryLoading ? "…" : pending.toLocaleString("en-US"),
            unit: "بانتظار الاستلام",
            icon: Truck,
            tone: "bg-info-soft text-info",
          },
        ]
      : []),
  ];

  return (
    <AppShell title="الرئيسية">
      <div className="space-y-7" dir="rtl">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-5">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold">نظام المخزون الذكي</h1>
            <p className="text-sm text-muted-foreground">
              مرحبًا {username || "بك"}
              <span className="mx-2">·</span>
              {new Date().toLocaleDateString("ar-SA", {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
            </p>
          </div>
          <Button variant="outline" onClick={() => void refresh()} disabled={refreshing}>
            <RefreshCw className={cn(refreshing && "animate-spin")} />
            {refreshing ? "جارٍ التحديث…" : "تحديث البيانات"}
          </Button>
        </header>

        {primary.length > 0 && (
          <section aria-label="العمليات اليومية" className="space-y-4">
            <h2 className="text-lg font-bold">العمليات اليومية</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
              {primary.map((item) => (
                <Shortcut key={item.id} item={item} prominent />
              ))}
            </div>
          </section>
        )}

        {metrics.length > 0 && (
          <section aria-label="متابعة النشاط" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {metrics.map((metric) => (
              <div
                key={metric.label}
                className="flex items-center gap-4 border-s-4 border-border bg-card px-4 py-5"
              >
                <span
                  className={cn(
                    "flex size-11 shrink-0 items-center justify-center rounded-md",
                    metric.tone,
                  )}
                >
                  <metric.icon className="size-5" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm text-muted-foreground">{metric.label}</div>
                  <div dir="ltr" className="text-start text-2xl font-bold tabular-nums">
                    {metric.value}
                  </div>
                  <div className="text-xs text-muted-foreground">{metric.unit}</div>
                </div>
              </div>
            ))}
          </section>
        )}

        {favorites.length > 0 && (
          <section aria-label="الاختصارات المفضلة" className="space-y-4">
            <h2 className="text-lg font-bold">اختصاراتي</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {favorites.map((item) => (
                <Shortcut key={item.id} item={item} />
              ))}
            </div>
          </section>
        )}

        <section aria-label="دليل العمليات" className="space-y-5 border-t pt-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="text-lg font-bold">دليل العمليات</h2>
            <div className="relative w-full sm:w-80">
              <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="البحث في العمليات"
                placeholder="بحث عن عملية…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="ps-10 pe-11"
              />
              {query && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="مسح البحث"
                  title="مسح البحث"
                  className="absolute end-0 top-0"
                  onClick={() => setQuery("")}
                >
                  <X />
                </Button>
              )}
            </div>
          </div>
          <Tabs value={activeGroup} onValueChange={setActiveGroup}>
            <TabsList className="h-auto w-full flex-wrap justify-start gap-1 bg-transparent p-0">
              <TabsTrigger value="all">الكل</TabsTrigger>
              {availableGroups.map((group) => (
                <TabsTrigger key={group.id} value={group.id}>
                  <group.icon className="size-4" />
                  {group.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {filtered.length === 0 ? (
            <div className="border-y py-10 text-center text-muted-foreground">
              {query ? "لا توجد عمليات مطابقة" : "لا توجد عمليات متاحة لهذا الحساب"}
            </div>
          ) : (
            <div className="space-y-6">
              {availableGroups.map((group) => {
                const items = filtered.filter((item) => item.group === group.id);
                return items.length ? (
                  <section key={group.id} aria-label={group.label} className="space-y-3">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-muted-foreground">
                      <group.icon className="size-4" />
                      {group.label}
                      <Badge variant="secondary">{items.length}</Badge>
                    </h3>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                      {items.map((item) => (
                        <Shortcut key={item.id} item={item} />
                      ))}
                    </div>
                  </section>
                ) : null;
              })}
            </div>
          )}
        </section>

        {(salesAllowed || (inventoryAllowed && canQuantity && canField("reorder_level"))) && (
          <div className="grid items-start gap-6 border-t pt-6 xl:grid-cols-2">
            {salesAllowed && (
              <section aria-label="آخر فواتير المبيعات" className="min-w-0 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="flex items-center gap-2 text-lg font-bold">
                    <FileText className="size-5 text-primary" />
                    آخر فواتير المبيعات
                  </h2>
                  <Button asChild variant="link" size="sm">
                    <Link to="/sales" search={{ view: "invoice" }}>
                      سجل المبيعات
                      <ArrowUpLeft />
                    </Link>
                  </Button>
                </div>
                {salesError ? (
                  <div role="status" className="bg-warning-soft p-4 text-warning-foreground">
                    تعذّر تحميل بيانات المبيعات
                    <Button variant="link" onClick={() => void loadSales()}>
                      إعادة المحاولة
                    </Button>
                  </div>
                ) : salesLoading ? (
                  <div className="py-10 text-center text-muted-foreground">
                    جارٍ تحميل الفواتير…
                  </div>
                ) : !recentInvoices.length ? (
                  <div className="border-y py-10 text-center text-muted-foreground">
                    لا توجد فواتير مبيعات مسجّلة
                  </div>
                ) : (
                  <div className="overflow-x-auto border-y">
                    <table className="w-full text-sm">
                      <thead>
                        <tr>
                          <th>الفاتورة / العميل</th>
                          <th>الإجمالي / ر.ي</th>
                          <th>الحالة</th>
                        </tr>
                      </thead>
                      <tbody>
                        {recentInvoices.map((invoice) => (
                          <tr key={invoice.id}>
                            <td>
                              <div className="font-bold">#{invoice.number}</div>
                              <div className="text-xs text-muted-foreground">
                                {invoice.customer_name || "عميل نقدي"}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {new Date(invoice.created_at).toLocaleDateString("ar-SA")}
                              </div>
                            </td>
                            <td dir="ltr" className="font-bold tabular-nums">
                              {money(Number(invoice.total_yer))}
                            </td>
                            <td>
                              <Badge
                                variant="secondary"
                                className={
                                  invoice.status === "posted"
                                    ? "bg-success-soft text-success"
                                    : invoice.status === "draft"
                                      ? "bg-warning-soft text-warning-foreground"
                                      : "bg-muted text-muted-foreground"
                                }
                              >
                                {invoice.status === "posted"
                                  ? "مرحّلة"
                                  : invoice.status === "draft"
                                    ? "مسودة"
                                    : invoice.status === "cancelled"
                                      ? "ملغاة"
                                      : invoice.status}
                              </Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}
            {inventoryAllowed && canQuantity && canField("reorder_level") && (
              <section aria-label="متابعة المخزون" className="min-w-0 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="flex items-center gap-2 text-lg font-bold">
                    <AlertTriangle className="size-5 text-warning-foreground" />
                    متابعة المخزون<Badge variant="secondary">{low.length}</Badge>
                  </h2>
                  <Button asChild variant="link" size="sm">
                    <Link to="/inventory" search={{ q: undefined }}>
                      سجل الأصناف
                      <ArrowUpLeft />
                    </Link>
                  </Button>
                </div>
                {!low.length ? (
                  <div className="border-y py-10 text-center text-muted-foreground">
                    {inventoryLoading ? "جارٍ تحميل المخزون…" : "لا توجد أصناف وصلت إلى حد الطلب"}
                  </div>
                ) : (
                  <div className="overflow-x-auto border-y">
                    <table className="w-full text-sm">
                      <thead>
                        <tr>
                          <th>الصنف</th>
                          <th>المخزون</th>
                          <th>حد الطلب</th>
                        </tr>
                      </thead>
                      <tbody>
                        {low.slice(0, 8).map((product) => (
                          <tr key={product.id}>
                            <td className="font-bold">{product.name}</td>
                            <td className="font-bold tabular-nums text-destructive">
                              {qty(product.id)}
                            </td>
                            <td className="tabular-nums">{Number(product.reorder_level)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}
