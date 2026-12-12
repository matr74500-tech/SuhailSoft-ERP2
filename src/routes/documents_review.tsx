import { serverSearchFilters } from "@/lib/server-search";
import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  FileSearch,
  Loader2,
  Printer,
  RefreshCw,
  Filter,
  X,
  ChevronLeft,
  ChevronRight,
  Download,
  Columns,
  Check,
  CheckCheck,
  Minus,
  Eye,
  Edit,
  Trash2,
  MoreHorizontal,
  Calendar,
  Search,
  Package,
  Truck,
  Receipt,
  CreditCard,
  Wallet,
  RotateCcw,
  ArrowUpDown,
  Copy,
  Mail,
  FileText,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/lib/use-auth";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { enqueueRpc } from "@/lib/offline/rpc-queue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableFooter,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/documents_review")({
  head: () => ({
    meta: [
      { title: "مراجعة الفواتير والسندات | نظام المخزون الذكي" },
      { name: "description", content: "مراجعة الفواتير والمستندات المالية مع بحث وفلاتر وتصدير" },

      { property: "og:title", content: "مراجعة الفواتير والسندات | نظام المخزون الذكي" },
      {
        property: "og:description",
        content: "مراجعة الفواتير والمستندات المالية مع بحث وفلاتر وتصدير",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: DocumentsReviewPage,
});

type SalesInvoice = Tables<"sales_invoices"> & {
  display_number?: string | null;
  document_date?: string | null;
  is_backdated?: boolean;
  customer_name?: string | null;
};
type SalesReturn = Tables<"sales_returns"> & {
  display_number?: string | null;
  document_date?: string | null;
  is_backdated?: boolean;
  customer_name?: string | null;
};
type Voucher = Tables<"vouchers"> & {
  display_number?: string | null;
  document_date?: string | null;
  is_backdated?: boolean;
  payee?: string | null;
};

type DocumentRow = Record<string, unknown> & { id: string; is_backdated?: boolean };

type DocTab = "sales" | "returns" | "receipts" | "payments";

const ALL_COLUMNS = {
  sales: [
    { key: "select", label: "", width: "w-10" },
    { key: "number", label: "الرقم", width: "w-24" },
    { key: "display_number", label: "الرقم المعروض", width: "w-28" },
    { key: "document_date", label: "تاريخ المستند", width: "w-28" },
    { key: "created_at", label: "تاريخ الإدخال", width: "w-28" },
    { key: "customer_name", label: "العميل", width: "w-36" },
    { key: "status", label: "الحالة", width: "w-24" },
    { key: "total_yer", label: "الإجمالي (ر.ي)", width: "w-28" },
    { key: "currency_code", label: "العملة", width: "w-20" },
    { key: "payment_method", label: "الدفع", width: "w-20" },
    { key: "notes", label: "ملاحظات", width: "w-40" },
  ],
  returns: [
    { key: "select", label: "", width: "w-10" },
    { key: "number", label: "الرقم", width: "w-24" },
    { key: "display_number", label: "الرقم المعروض", width: "w-28" },
    { key: "document_date", label: "تاريخ المستند", width: "w-28" },
    { key: "customer_name", label: "العميل", width: "w-36" },
    { key: "status", label: "الحالة", width: "w-24" },
    { key: "total_yer", label: "الإجمالي (ر.ي)", width: "w-28" },
    { key: "notes", label: "ملاحظات", width: "w-40" },
  ],
  vouchers: [
    { key: "select", label: "", width: "w-10" },
    { key: "number", label: "الرقم", width: "w-24" },
    { key: "display_number", label: "الرقم المعروض", width: "w-28" },
    { key: "document_date", label: "تاريخ المستند", width: "w-28" },
    { key: "kind", label: "النوع", width: "w-20" },
    { key: "payee", label: "الطرف", width: "w-36" },
    { key: "status", label: "الحالة", width: "w-24" },
    { key: "amount", label: "المبلغ", width: "w-24" },
    { key: "currency_code", label: "العملة", width: "w-20" },
    { key: "category", label: "الفئة", width: "w-24" },
    { key: "notes", label: "ملاحظات", width: "w-40" },
  ],
};

const STATUS_BADGE: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  draft: "secondary",
  posted: "default",
  cancelled: "destructive",
  reversed: "outline",
  void: "destructive",
};

function DocumentsReviewPage() {
  const { canAction } = useAuth();
  const [tab, setTab] = useState<DocTab>("sales");
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<Record<DocTab, DocumentRow[]>>({
    sales: [],
    returns: [],
    receipts: [],
    payments: [],
  });
  const [totalCount, setTotalCount] = useState<Record<DocTab, number>>({
    sales: 0,
    returns: 0,
    receipts: 0,
    payments: 0,
  });
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);

  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [dateMode, setDateMode] = useState<"doc" | "created">("doc");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [onlyBackdated, setOnlyBackdated] = useState(false);
  const [sortBy, setSortBy] = useState<string>("created_at");
  const [sortDesc, setSortDesc] = useState(true);

  const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set());
  const [selectAll, setSelectAll] = useState(false);

  const [visibleColumns, setVisibleColumns] = useState<Record<DocTab, string[]>>({
    sales: ["number", "display_number", "document_date", "customer_name", "status", "total_yer"],
    returns: ["number", "display_number", "document_date", "customer_name", "status", "total_yer"],
    receipts: ["number", "display_number", "document_date", "kind", "payee", "status", "amount"],
    payments: ["number", "display_number", "document_date", "kind", "payee", "status", "amount"],
  });

  const [showColumnPicker, setShowColumnPicker] = useState(false);
  const [showExportDialog, setShowExportDialog] = useState(false);

  // Fetch data from server with pagination, sorting, filtering
  const latestRequest = useRef<AbortController | null>(null);
  const fetchData = useCallback(
    async (tabName: DocTab) => {
      latestRequest.current?.abort();
      const request = new AbortController();
      latestRequest.current = request;
      setLoading(true);
      try {
        const from = page * pageSize;
        const to = from + pageSize - 1;

        const baseQuery =
          tabName === "sales"
            ? supabase.from("sales_invoices").select("*", { count: "exact" })
            : tabName === "returns"
              ? supabase.from("sales_returns").select("*", { count: "exact" })
              : supabase
                  .from("vouchers")
                  .select("*", { count: "exact" })
                  .eq("kind", tabName === "receipts" ? "receipt" : "payment");
        let query = baseQuery.order(sortBy, { ascending: !sortDesc }).order("id").range(from, to);

        if (statusFilter !== "all") query = query.eq("status", statusFilter);
        if (onlyBackdated) query = query.eq("is_backdated", true);
        const dateColumn = dateMode === "doc" ? "document_date" : "created_at";
        if (dateFrom) query = query.gte(dateColumn, dateFrom);
        if (dateTo) {
          if (dateMode === "doc") query = query.lte(dateColumn, dateTo);
          else {
            const nextDay = new Date(`${dateTo}T00:00:00Z`);
            nextDay.setUTCDate(nextDay.getUTCDate() + 1);
            query = query.lt(dateColumn, nextDay.toISOString());
          }
        }
        const partyColumn =
          tabName === "sales" || tabName === "returns" ? "customer_name" : "payee";
        for (const filter of serverSearchFilters(
          search,
          [partyColumn, "notes", "display_number"],
          "number",
        )) {
          query = query.or(filter);
        }

        const { data: rows, error, count } = await query.abortSignal(request.signal);
        if (request.signal.aborted) return;
        if (error) throw error;

        // Transform data to match expected shape with computed fields
        const transformedRows = (rows ?? []).map((row) => ({
          ...row,
          display_number: row.display_number ?? row.number?.toString() ?? "",
          document_date: row.document_date ?? row.created_at?.slice(0, 10) ?? "",
          customer_name:
            (row as unknown as { customer_name?: string | null }).customer_name ??
            (row as unknown as { payee?: string | null }).payee ??
            "",
        }));

        setData((prev) => ({ ...prev, [tabName]: transformedRows }));
        setTotalCount((prev) => ({ ...prev, [tabName]: count ?? 0 }));
      } catch (e: unknown) {
        if (!request.signal.aborted) {
          setData((prev) => ({ ...prev, [tabName]: [] }));
          setTotalCount((prev) => ({ ...prev, [tabName]: 0 }));
          toast.error((e instanceof Error ? e.message : String(e)) || "تعذر التحميل");
        }
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    },
    [
      page,
      pageSize,
      search,
      dateFrom,
      dateTo,
      dateMode,
      statusFilter,
      onlyBackdated,
      sortBy,
      sortDesc,
    ],
  );

  useEffect(() => {
    setLoading(true);
    setSelectedRows(new Set());
    setSelectAll(false);
    const timer = window.setTimeout(() => void fetchData(tab), 250);
    return () => {
      window.clearTimeout(timer);
      latestRequest.current?.abort();
    };
  }, [fetchData, tab]);

  const currentData = useMemo(() => data[tab] ?? [], [data, tab]);
  const currentCount = totalCount[tab] ?? 0;
  const totalPages = Math.ceil(currentCount / pageSize);

  const summary = useMemo(() => {
    return {
      count: currentCount,
      total: currentData.reduce((s, r) => s + Number(r["total_yer"] ?? r["amount"] ?? 0), 0),
      drafts: currentData.filter((r) => r["status"] === "draft").length,
      posted: currentData.filter((r) => r["status"] === "posted").length,
    };
  }, [currentData, currentCount]);

  // Selection handlers
  const toggleRow = (id: string) => {
    setSelectedRows((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (selectAll) {
      setSelectedRows(new Set());
      setSelectAll(false);
    } else {
      setSelectedRows(new Set(currentData.map((r) => r.id)));
      setSelectAll(true);
    }
  };

  const isSelected = (id: string) => selectedRows.has(id);
  const anySelected = selectedRows.size > 0;

  // Bulk actions
  const bulkPost = async () => {
    if (!anySelected) return;
    for (const id of selectedRows) {
      try {
        if (tab === "sales" || tab === "returns") {
          await enqueueRpc({
            id: crypto.randomUUID(),
            name: "post_sale_offline",
            args: { _id: id, _operation_id: crypto.randomUUID() },
          });
        } else {
          await enqueueRpc({
            id: crypto.randomUUID(),
            name: "post_voucher_offline",
            args: { _id: id, _operation_id: crypto.randomUUID() },
          });
        }
      } catch (e: unknown) {
        toast.error(`فشل ترحيل ${id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    toast.success(`تم ترحيل ${selectedRows.size} مستند`);
    fetchData(tab);
    setSelectedRows(new Set());
    setSelectAll(false);
  };

  const bulkPrint = () => {
    const ids = Array.from(selectedRows);
    ids.forEach((id) => {
      const win = window.open(`/print/${tab}/${id}`, "_blank");
      if (win) setTimeout(() => win.close(), 2000);
    });
  };

  const exportCSV = () => {
    const columns = ALL_COLUMNS[tab === "receipts" || tab === "payments" ? "vouchers" : tab]
      .filter((c) => visibleColumns[tab].includes(c.key) || c.key === "select")
      .map((c) => c.key);
    const rows = currentData.map((r) =>
      columns.map((c) => {
        if (c === "select") return "";
        let val = r[c];
        if (c === "created_at" || c === "document_date")
          val = typeof val === "string" ? val.slice(0, 10) : "";
        if (c === "total_yer" || c === "amount") val = Number(val || 0).toLocaleString("ar-YE");
        if (c === "status") {
          const status = typeof val === "string" ? val : "";
          return STATUS_BADGE[status] || status;
        }
        return val ?? "";
      }),
    );
    const header = columns.map((c) => {
      const col = ALL_COLUMNS[tab === "receipts" || tab === "payments" ? "vouchers" : tab].find(
        (x) => x.key === c,
      );
      return col?.label || c;
    });
    const csv = [
      header.join(","),
      ...rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")),
    ].join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${tab}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  function handleSort(key: string) {
    if (sortBy === key) setSortDesc((d) => !d);
    else {
      setSortBy(key);
      setSortDesc(false);
    }
    setPage(0);
  }

  function Cell({ row, colKey }: { row: DocumentRow; colKey: string }) {
    const val = row[colKey];
    switch (colKey) {
      case "select":
        return <Checkbox checked={isSelected(row.id)} onCheckedChange={(e) => toggleRow(row.id)} />;
      case "status":
        return (
          <Badge variant={STATUS_BADGE[typeof val === "string" ? val : ""] || "secondary"}>
            {String(val ?? "")}
          </Badge>
        );
      case "total_yer":
      case "amount":
        return (
          <span className="font-mono tabular-nums">{Number(val || 0).toLocaleString("ar-YE")}</span>
        );
      case "created_at":
      case "document_date":
        return typeof val === "string" && val ? val.slice(0, 10) : "—";
      case "kind":
        return <Badge variant="outline">{val === "receipt" ? "قبض" : "صرف"}</Badge>;
      case "is_backdated":
        return val ? (
          <Badge variant="outline" className="text-amber-700 border-amber-300">
            قديم
          </Badge>
        ) : null;
      default:
        return <span>{val == null ? "—" : String(val)}</span>;
    }
  }

  const columns = ALL_COLUMNS[tab === "receipts" || tab === "payments" ? "vouchers" : tab].filter(
    (c) => c.key === "select" || visibleColumns[tab].includes(c.key),
  );

  return (
    <AppShell>
      <div className="space-y-4 p-4">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileSearch className="size-5 text-primary" />
            <h2 className="font-bold text-lg">مراجعة الفواتير والسندات</h2>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => fetchData(tab)} disabled={loading}>
              <RefreshCw className={`size-4 ml-1 ${loading ? "animate-spin" : ""}`} /> تحديث
            </Button>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm">
                  <Columns className="size-4 ml-1" /> أعمدة
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-64" align="end">
                <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
                  أعمدة {tab === "sales" ? "المبيعات" : tab === "returns" ? "المرتجعات" : "السندات"}
                </p>
                {ALL_COLUMNS[tab === "receipts" || tab === "payments" ? "vouchers" : tab]
                  .filter((c) => c.key !== "select")
                  .map((c) => (
                    <label
                      key={c.key}
                      className="flex items-center gap-2 px-2 py-1 hover:bg-accent cursor-pointer"
                    >
                      <Checkbox
                        checked={visibleColumns[tab].includes(c.key)}
                        onCheckedChange={(e) =>
                          setVisibleColumns((prev) => {
                            const arr = prev[tab].includes(c.key)
                              ? prev[tab].filter((x) => x !== c.key)
                              : [...prev[tab], c.key];
                            return { ...prev, [tab]: arr };
                          })
                        }
                      />
                      <span className="text-sm">{c.label}</span>
                    </label>
                  ))}
              </PopoverContent>
            </Popover>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm">
                  <Download className="size-4 ml-1" /> تصدير
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-56" align="end">
                <Button variant="outline" className="w-full justify-start" onClick={exportCSV}>
                  <Download className="size-4 ml-1" /> CSV (المصفى)
                </Button>
                <Button
                  variant="outline"
                  className="w-full justify-start"
                  onClick={() => {
                    /* PDF */
                  }}
                >
                  <FileText className="size-4 ml-1" /> PDF (قريباً)
                </Button>
              </PopoverContent>
            </Popover>
          </div>
        </div>

        {/* Summary Cards */}
        <div className="grid gap-3 sm:grid-cols-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">المستندات</CardTitle>
            </CardHeader>
            <CardContent className="text-2xl font-bold">{summary.count}</CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">الإجمالي</CardTitle>
            </CardHeader>
            <CardContent className="text-2xl font-bold">
              {summary.total.toLocaleString("ar-YE")}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">مسودات</CardTitle>
            </CardHeader>
            <CardContent className="text-2xl font-bold text-amber-600">
              {summary.drafts}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">مرحلة</CardTitle>
            </CardHeader>
            <CardContent className="text-2xl font-bold text-green-600">
              {summary.posted}
            </CardContent>
          </Card>
        </div>

        {/* Filters */}
        <Card className="p-4 shadow-card">
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-6">
            <div className="space-y-1 lg:col-span-2">
              <Label>بحث فوري</Label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                <Input
                  placeholder="رقم، عميل/طرف، ملاحظة..."
                  value={search}
                  maxLength={80}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                  className="pl-10"
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label>تاريخ على</Label>
              <Select
                value={dateMode}
                onValueChange={(v) => {
                  setDateMode(v as "doc" | "created");
                  setPage(0);
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="doc">تاريخ المستند</SelectItem>
                  <SelectItem value="created">تاريخ الإدخال</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>الحالة</Label>
              <Select
                value={statusFilter}
                onValueChange={(v) => {
                  setStatusFilter(v);
                  setPage(0);
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">الكل</SelectItem>
                  <SelectItem value="draft">مسودة</SelectItem>
                  <SelectItem value="posted">مرحّل</SelectItem>
                  <SelectItem value="cancelled">ملغى</SelectItem>
                  <SelectItem value="reversed">معكوس</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>من</Label>
              <Input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(0);
                }}
              />
            </div>
            <div className="space-y-1">
              <Label>إلى</Label>
              <Input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(0);
                }}
              />
            </div>
            <div className="flex items-end gap-2 pb-1">
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyBackdated}
                  onChange={(e) => {
                    setOnlyBackdated(e.target.checked);
                    setPage(0);
                  }}
                  className="rounded"
                />
                تواريخ قديمة فقط
              </label>
            </div>
          </div>
        </Card>

        {/* Tabs */}
        <Tabs
          value={tab}
          onValueChange={(v) => {
            setTab(v as DocTab);
            setPage(0);
          }}
          dir="rtl"
        >
          <TabsList className="flex-wrap">
            <TabsTrigger value="sales">فواتير البيع</TabsTrigger>
            <TabsTrigger value="returns">مرتجعات المبيعات</TabsTrigger>
            <TabsTrigger value="receipts">سندات قبض</TabsTrigger>
            <TabsTrigger value="payments">سندات صرف</TabsTrigger>
          </TabsList>

          <TabsContent value="sales">
            <DocumentTable
              tab="sales"
              rows={currentData}
              columns={columns}
              loading={loading}
              onSort={handleSort}
              sortBy={sortBy}
              sortDesc={sortDesc}
              selectedRows={selectedRows}
              onToggleRow={toggleRow}
              onToggleAll={toggleAll}
              selectAll={selectAll}
              anySelected={anySelected}
              onBulkPost={bulkPost}
              onBulkPrint={bulkPrint}
            />
          </TabsContent>

          <TabsContent value="returns">
            <DocumentTable
              tab="returns"
              rows={currentData}
              columns={columns}
              loading={loading}
              onSort={handleSort}
              sortBy={sortBy}
              sortDesc={sortDesc}
              selectedRows={selectedRows}
              onToggleRow={toggleRow}
              onToggleAll={toggleAll}
              selectAll={selectAll}
              anySelected={anySelected}
              onBulkPost={bulkPost}
              onBulkPrint={bulkPrint}
            />
          </TabsContent>

          <TabsContent value="receipts">
            <DocumentTable
              tab="receipts"
              rows={currentData}
              columns={columns}
              loading={loading}
              onSort={handleSort}
              sortBy={sortBy}
              sortDesc={sortDesc}
              selectedRows={selectedRows}
              onToggleRow={toggleRow}
              onToggleAll={toggleAll}
              selectAll={selectAll}
              anySelected={anySelected}
              onBulkPost={bulkPost}
              onBulkPrint={bulkPrint}
            />
          </TabsContent>

          <TabsContent value="payments">
            <DocumentTable
              tab="payments"
              rows={currentData}
              columns={columns}
              loading={loading}
              onSort={handleSort}
              sortBy={sortBy}
              sortDesc={sortDesc}
              selectedRows={selectedRows}
              onToggleRow={toggleRow}
              onToggleAll={toggleAll}
              selectAll={selectAll}
              anySelected={anySelected}
              onBulkPost={bulkPost}
              onBulkPrint={bulkPrint}
            />
          </TabsContent>
        </Tabs>

        {/* Pagination */}
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>
            صفحة {page + 1} من {totalPages} — إجمالي {currentCount} نتيجة
          </span>
          <div className="flex gap-2">
            <Select
              value={String(pageSize)}
              onValueChange={(v) => {
                setPageSize(Number(v));
                setPage(0);
              }}
            >
              <SelectTrigger className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="25">25</SelectItem>
                <SelectItem value="50">50</SelectItem>
                <SelectItem value="100">100</SelectItem>
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              disabled={page === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
            >
              <ChevronRight className="size-4" /> السابق
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page + 1 >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              التالي <ChevronLeft className="size-4" />
            </Button>
          </div>
        </div>

        {/* Bulk Action Bar */}
        {anySelected && (
          <div className="fixed bottom-4 right-4 left-4 md:left-auto md:right-4 md:w-auto z-50 animate-slide-up bg-card border shadow-lg p-3 rounded-xl flex flex-wrap items-center gap-2">
            <span className="font-medium">محدد: {selectedRows.size}</span>
            <Button onClick={bulkPost} disabled={loading}>
              <CheckCheck className="size-4 ml-1" /> ترحيل المحدد
            </Button>
            <Button variant="outline" onClick={bulkPrint}>
              <Printer className="size-4 ml-1" /> طباعة المحدد
            </Button>
            <Button variant="outline" onClick={exportCSV}>
              <Download className="size-4 ml-1" /> تصدير CSV
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setSelectedRows(new Set());
                setSelectAll(false);
              }}
            >
              <X className="size-4" /> إلغاء
            </Button>
          </div>
        )}
      </div>
    </AppShell>
  );
}

function DocumentTable({
  tab,
  rows,
  columns,
  loading,
  onSort,
  sortBy,
  sortDesc,
  selectedRows,
  onToggleRow,
  onToggleAll,
  selectAll,
  anySelected,
  onBulkPost,
  onBulkPrint,
}: {
  tab: DocTab;
  rows: DocumentRow[];
  columns: { key: string; label: string; width: string }[];
  loading: boolean;
  onSort: (key: string) => void;
  sortBy: string;
  sortDesc: boolean;
  selectedRows: Set<string>;
  onToggleRow: (id: string) => void;
  onToggleAll: () => void;
  selectAll: boolean;
  anySelected: boolean;
  onBulkPost: () => void;
  onBulkPrint: () => void;
}) {
  if (loading && rows.length === 0) {
    return (
      <div className="py-10 text-center text-muted-foreground">
        <Loader2 className="size-8 animate-spin mx-auto mb-2" /> جارٍ التحميل...
      </div>
    );
  }

  return (
    <div className="rounded-lg border overflow-hidden">
      {/* Toolbar */}
      <div className="p-2 bg-muted/50 border-b flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Checkbox
            checked={selectAll}
            onCheckedChange={(e) => onToggleAll()}
            aria-label="تحديد الكل"
          />
          <span className="text-sm text-muted-foreground">تحديد الكل ({rows.length})</span>
        </div>
        <div className="flex items-center gap-2">
          {anySelected && (
            <>
              <Button size="sm" onClick={onBulkPost}>
                <CheckCheck className="size-3 ml-1" /> ترحيل
              </Button>
              <Button size="sm" variant="outline" onClick={onBulkPrint}>
                <Printer className="size-3 ml-1" /> طباعة
              </Button>
              <Button size="sm" variant="ghost" onClick={onToggleAll}>
                <X className="size-3 ml-1" /> إلغاء التحديد
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((col) => (
                <TableHead
                  key={col.key}
                  className={cn("p-2 text-right cursor-pointer select-none", col.width)}
                  onClick={() => col.key !== "select" && onSort(col.key)}
                >
                  <div className="flex items-center justify-end gap-1">
                    <span>{col.label}</span>
                    {col.key !== "select" && sortBy === col.key && (
                      <ArrowUpDown className={cn("size-3", sortDesc ? "rotate-180" : "")} />
                    )}
                  </div>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={columns.length}
                  className="p-8 text-center text-muted-foreground"
                >
                  لا توجد نتائج مطابقة للفلاتر
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => (
                <TableRow
                  key={row.id}
                  className={cn(
                    row.is_backdated ? "bg-amber-50/80 dark:bg-amber-950/20" : "",
                    "hover:bg-muted/30",
                  )}
                >
                  {columns.map((col) => (
                    <TableCell key={col.key} className={cn("p-2", col.width)}>
                      {col.key === "select" ? (
                        <Checkbox
                          checked={selectedRows.has(row.id)}
                          onCheckedChange={(e) => onToggleRow(row.id)}
                        />
                      ) : (
                        <Cell row={row} colKey={col.key} />
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function Cell({ row, colKey }: { row: DocumentRow; colKey: string }) {
  const val = row[colKey];
  switch (colKey) {
    case "status": {
      const variant = typeof val === "string" ? (STATUS_BADGE[val] ?? "secondary") : "secondary";
      return <Badge variant={variant}>{String(val ?? "")}</Badge>;
    }
    case "total_yer":
    case "amount":
      return (
        <span className="font-mono tabular-nums">{Number(val || 0).toLocaleString("ar-YE")}</span>
      );
    case "created_at":
    case "document_date":
      return typeof val === "string" && val ? val.slice(0, 10) : "—";
    case "kind":
      return <Badge variant="outline">{val === "receipt" ? "قبض" : "صرف"}</Badge>;
    case "is_backdated":
      return val ? (
        <Badge variant="outline" className="text-amber-700 border-amber-300">
          تاريخ قديم
        </Badge>
      ) : null;
    default:
      return <span>{val == null ? "—" : String(val)}</span>;
  }
}
