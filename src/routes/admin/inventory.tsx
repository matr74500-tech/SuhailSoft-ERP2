import {
  exactProductIdentifier,
  indexSearchFields,
  productSearchFields,
  rankSearchIndex,
} from "@/lib/arabic";
import { useState, useEffect, useMemo, useCallback } from "react";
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
  Package,
  Box,
  Tag,
  Barcode,
  RotateCcw,
  Save,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/lib/use-auth";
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
import { formatNumber } from "@/lib/arabic";

export const Route = createFileRoute("/admin/inventory")({
  head: () => ({
    meta: [
      { title: "إدارة المخزون | نظام المخزون الذكي" },
      { name: "description", content: "تعديل وإكمال بيانات الأصناف والمخزون" },

      { property: "og:title", content: "إدارة المخزون | نظام المخزون الذكي" },
      { property: "og:description", content: "تعديل وإكمال بيانات الأصناف والمخزون" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AdminInventoryPage,
});

type Product = Tables<"products">;
type Category = Tables<"categories">;
type Warehouse = Tables<"warehouses">;
type Stock = Tables<"stock">;

const REQUIRED_FIELDS = [
  { key: "name", label: "الاسم", required: true },
  { key: "code", label: "الكود", required: true },
  { key: "unit", label: "الوحدة", required: true },
  { key: "price", label: "سعر التجزئة", required: true },
  { key: "cost", label: "التكلفة", required: false },
  { key: "price_wholesale", label: "سعر الجملة", required: false },
  { key: "price_half", label: "نصف الجملة", required: false },
  { key: "price_bulk", label: "سعر الكمية", required: false },
  { key: "category_id", label: "الفئة", required: true },
  { key: "warehouse_id", label: "المستودع الافتراضي", required: true },
  { key: "barcode", label: "الباركود", required: false },
  { key: "custom_barcode", label: "باركود مخصص", required: false },
  { key: "reorder_level", label: "حد إعادة الطلب", required: false },
  { key: "reorder_qty", label: "كمية إعادة الطلب", required: false },
  { key: "pack_capacity", label: "سعة العبوة", required: false },
  { key: "major_unit", label: "الوحدة الكبرى", required: false },
  { key: "shelf", label: "الرف", required: false },
  { key: "supplier", label: "المورد", required: false },
  { key: "description", label: "الوصف", required: false },
] as const;

function AdminInventoryPage() {
  const { canAction, session } = useAuth();
  const user = session?.user;
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterCategory, setFilterCategory] = useState<string>("all");
  const [filterWarehouse, setFilterWarehouse] = useState<string>("all");
  const [filterStock, setFilterStock] = useState<string>("all"); // all, zero, low, has
  const [showMissingOnly, setShowMissingOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(50);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [bulkAction, setBulkAction] = useState<
    "none" | "update_warehouse" | "update_category" | "delete"
  >("none");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkWarehouseId, setBulkWarehouseId] = useState<string>("");
  const [bulkCategoryId, setBulkCategoryId] = useState<string>("");

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [cats, whs] = await Promise.all([
        supabase.from("categories").select("*").order("name"),
        supabase.from("warehouses").select("*").order("name"),
      ]);
      setCategories(cats.data ?? []);
      setWarehouses(whs.data ?? []);

      // Products are read through the permission-aware lookup; direct table reads are denied.
      const { data: visible, error } = await supabase.rpc("visible_products");
      if (error) throw error;
      setCatalog(
        ((visible ?? []) as unknown as Product[]).sort((a, b) =>
          String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")),
        ),
      );
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const searchIndex = useMemo(() => indexSearchFields(catalog, productSearchFields), [catalog]);
  const matches = useMemo(
    () =>
      rankSearchIndex(
        searchIndex.filter(
          ({ item: p }) =>
            (filterCategory === "all" || p.category_id === filterCategory) &&
            (filterWarehouse === "all" || p.warehouse_id === filterWarehouse) &&
            (!showMissingOnly ||
              !p.code ||
              !p.barcode ||
              !p.custom_barcode ||
              !p.category_id ||
              !p.warehouse_id ||
              (p.price || 0) <= 0 ||
              (p.cost || 0) <= 0),
        ),
        searchQuery,
        exactProductIdentifier,
      ),
    [searchIndex, searchQuery, filterCategory, filterWarehouse, showMissingOnly],
  );
  const totalCount = matches.length;
  const currentPage = Math.min(page, Math.max(1, Math.ceil(totalCount / pageSize)));
  const products = useMemo(
    () => matches.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [matches, currentPage, pageSize],
  );
  const filteredProducts = products;

  const stats = useMemo(() => {
    const withMissing = products.filter(
      (p) =>
        !p.code ||
        !p.barcode ||
        !p.custom_barcode ||
        !p.category_id ||
        !p.warehouse_id ||
        (p.price || 0) <= 0 ||
        (p.cost || 0) <= 0,
    ).length;
    const zeroStock = products.filter((p) => {
      const attrs = p.attributes as { stock?: number };
      return (attrs?.stock || 0) <= 0;
    }).length;
    const lowStock = products.filter((p) => {
      const attrs = p.attributes as { stock?: number };
      return (attrs?.stock || 0) > 0 && (attrs?.stock || 0) <= (p.reorder_level || 10);
    }).length;
    return { total: products.length, missing: withMissing, zeroStock, lowStock };
  }, [products]);

  function checkMissing(product: Product) {
    const missing: string[] = [];
    // إظهار الحقول الناقصة كإشارة بصرية، لكن لا تحول دون الحفظ أو العرض
    if (!product.code) missing.push("كود");
    if (!product.barcode && !product.custom_barcode) missing.push("باركود");
    if (!product.category_id) missing.push("فئة");
    if (!product.warehouse_id) missing.push("مستودع");
    if (!product.price || product.price <= 0) missing.push("سعر");
    if (!product.cost || product.cost <= 0) missing.push("تكلفة");
    if (!product.reorder_level) missing.push("حد طلب");
    return missing;
  }

  function openEdit(p: Product) {
    setEditingProduct({ ...p });
  }
  function closeEdit() {
    setEditingProduct(null);
  }

  async function saveProduct() {
    if (!editingProduct) return;
    if (!editingProduct.name?.trim()) {
      toast.error("الاسم مطلوب");
      return;
    }
    if (!editingProduct.code?.trim()) {
      toast.error("الكود مطلوب");
      return;
    }
    if (!editingProduct.unit?.trim()) {
      toast.error("الوحدة مطلوبة");
      return;
    }
    if (!editingProduct.price || editingProduct.price <= 0) {
      toast.error("سعر التجزئة مطلوب");
      return;
    }
    if (!editingProduct.category_id) {
      toast.error("الفئة مطلوبة");
      return;
    }
    if (!editingProduct.warehouse_id) {
      toast.error("المستودع مطلوب");
      return;
    }

    // السماح بالحفظ حتى لو كانت بعض الحقول الاختيارية فارغة (سيتم تحديثها لاحقاً)
    // الحقول التالية اختيارية: barcode, custom_barcode, price_wholesale, price_half, price_bulk, price_special,
    // reorder_level, reorder_qty, pack_capacity, major_unit, shelf, supplier, description

    setIsSaving(true);
    try {
      const payload = {
        name: editingProduct.name,
        code: editingProduct.code,
        barcode: editingProduct.barcode,
        custom_barcode: editingProduct.custom_barcode,
        unit: editingProduct.unit,
        price: editingProduct.price,
        cost: editingProduct.cost || 0,
        price_wholesale: editingProduct.price_wholesale || 0,
        price_half: editingProduct.price_half || 0,
        price_bulk: editingProduct.price_bulk || 0,
        price_special: editingProduct.price_special || 0,
        category_id: editingProduct.category_id,
        warehouse_id: editingProduct.warehouse_id,
        reorder_level: editingProduct.reorder_level || 0,
        reorder_qty: editingProduct.reorder_qty || 0,
        pack_capacity: editingProduct.pack_capacity || 0,
        major_unit: editingProduct.major_unit,
        shelf: editingProduct.shelf,
        supplier: editingProduct.supplier,
        description: editingProduct.description,
        attributes: editingProduct.attributes,
      };

      await supabase.from("products").update(payload).eq("id", editingProduct.id);
      toast.success("تم تحديث الصنف");
      closeEdit();
      loadData();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setIsSaving(false);
    }
  }

  async function deleteProduct(id: string) {
    if (!confirm("حذف الصنف؟ لا يمكن التراجع.")) return;
    try {
      await supabase.from("products").delete().eq("id", id);
      toast.success("تم الحذف");
      loadData();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  }

  async function bulkUpdate() {
    if (selectedIds.size === 0) {
      toast.error("اختر أصنافاً أولاً");
      return;
    }
    try {
      if (bulkAction === "update_warehouse" && bulkWarehouseId) {
        await supabase
          .from("products")
          .update({ warehouse_id: bulkWarehouseId })
          .in("id", Array.from(selectedIds));
        toast.success(`تم تحديث مستودع ${selectedIds.size} صنف`);
      }
      if (bulkAction === "update_category" && bulkCategoryId) {
        await supabase
          .from("products")
          .update({ category_id: bulkCategoryId })
          .in("id", Array.from(selectedIds));
        toast.success(`تم تحديث فئة ${selectedIds.size} صنف`);
      }
      setSelectedIds(new Set());
      setBulkAction("none");
      loadData();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  }

  async function exportCSV() {
    const { data: visible } = await supabase.rpc("visible_products");
    if (!visible) return;
    const data = (visible as unknown as Product[])
      .slice()
      .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "", "ar"));
    const headers = [
      "id",
      "name",
      "code",
      "barcode",
      "custom_barcode",
      "unit",
      "price",
      "cost",
      "price_wholesale",
      "price_half",
      "price_bulk",
      "category_id",
      "warehouse_id",
      "reorder_level",
      "reorder_qty",
      "stock",
    ];
    const rows = data.map((p) => {
      const attrs = p.attributes as { stock?: number };
      return [
        p.id,
        p.name,
        p.code || "",
        p.barcode || "",
        p.custom_barcode || "",
        p.unit,
        p.price,
        p.cost || 0,
        p.price_wholesale || 0,
        p.price_half || 0,
        p.price_bulk || 0,
        p.category_id || "",
        p.warehouse_id || "",
        p.reorder_level || 0,
        p.reorder_qty || 0,
        attrs?.stock || 0,
      ]
        .map((v) => `"${v}"`)
        .join(",");
    });
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `products_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    toast.success("تم تصدير CSV");
  }

  async function importCSV(file: File) {
    const text = await file.text();
    const lines = text
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l);
    if (lines.length < 2) {
      toast.error("ملف غير صالح");
      return;
    }
    const headers = (lines[0] ?? "").split(",").map((h) => h.replace(/"/g, "").trim());
    let success = 0,
      errors = 0;
    for (let i = 1; i < lines.length; i++) {
      try {
        const values = (lines[i] ?? "").split(",").map((v) => v.replace(/"/g, "").trim());
        const row: Record<string, string> = {};
        headers.forEach((h, idx) => (row[h] = values[idx] ?? ""));

        const payload = {
          name: row["name"] ?? "",
          code: row["code"] ?? "",
          barcode: row["barcode"] || null,
          custom_barcode: row["custom_barcode"] || null,
          unit: row["unit"] ?? "",
          price: Number(row["price"]) || 0,
          cost: Number(row["cost"]) || 0,
          price_wholesale: Number(row["price_wholesale"]) || 0,
          price_half: Number(row["price_half"]) || 0,
          price_bulk: Number(row["price_bulk"]) || 0,
          category_id: row["category_id"] || null,
          warehouse_id: row["warehouse_id"] || null,
          reorder_level: Number(row["reorder_level"]) || 0,
          reorder_qty: Number(row["reorder_qty"]) || 0,
        };

        // السماح بالاستيراد حتى إذا كانت بعض الحقول اختيارية (سيتم تحديثها لاحقاً)
        const hasRequired =
          payload.name &&
          payload.code &&
          payload.unit &&
          payload.price > 0 &&
          payload.category_id &&
          payload.warehouse_id;
        if (hasRequired) {
          const { error } = await supabase.from("products").upsert(payload, { onConflict: "code" });
          if (error) throw error;
          success++;
        } else {
          errors++;
        }
      } catch {
        errors++;
      }
    }
    toast.success(`تم الاستيراد: ${success} نجح، ${errors} فشل`);
    loadData();
  }

  function handleFileImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) importCSV(file);
    e.target.value = "";
  }

  const totalPages = Math.ceil(totalCount / pageSize);

  return (
    <AppShell title="إدارة بيانات المخزون">
      <div className="h-full flex flex-col">
        <header className="sticky top-0 z-10 bg-card border-b p-4 flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-4">
            <h1 className="font-bold text-2xl">إدارة بيانات المخزون</h1>
            <Badge variant="secondary">الكل: {stats.total}</Badge>
            <Badge
              className={
                stats.missing > 0 ? "bg-red-100 text-red-700" : "bg-green-100 text-green-700"
              }
            >
              ناقصة: {stats.missing}
            </Badge>
            <Badge
              className={
                stats.zeroStock > 0
                  ? "bg-orange-100 text-orange-700"
                  : "bg-green-100 text-green-700"
              }
            >
              صفر مخزون: {stats.zeroStock}
            </Badge>
            <Badge
              className={
                stats.lowStock > 0 ? "bg-yellow-100 text-yellow-700" : "bg-green-100 text-green-700"
              }
            >
              مخزون منخفض: {stats.lowStock}
            </Badge>
          </div>
          <div className="flex-1" />
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={exportCSV}>
              <Download className="h-4 w-4 mr-1" /> تصدير CSV
            </Button>
            <input
              type="file"
              accept=".csv"
              onChange={handleFileImport}
              className="hidden"
              id="csv-import"
              ref={(e) => {
                if (e)
                  (window as Window & { csvImportRef?: HTMLInputElement | null }).csvImportRef = e;
              }}
            />
            <Button
              variant="outline"
              onClick={() =>
                (
                  window as Window & { csvImportRef?: HTMLInputElement | null }
                ).csvImportRef?.click()
              }
            >
              <Upload className="h-4 w-4 mr-1" /> استيراد CSV
            </Button>
            <Button
              className="bg-primary text-primary-foreground"
              onClick={() => {
                /* create new product */ toast.info("استخدم استيراد CSV أو أضف من قاعدة البيانات");
              }}
            >
              <Plus className="h-4 w-4 mr-1" /> صنف جديد
            </Button>
          </div>
        </header>

        <main className="flex-1 overflow-auto p-4">
          {/* Filters */}
          <Card className="mb-4">
            <CardContent className="p-4">
              <div className="grid grid-cols-1 md:grid-cols-5 gap-4 items-end">
                <div className="relative flex-1 min-w-[250px] md:col-span-2">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="بحث بالاسم، الكود، الباركود..."
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setPage(1);
                    }}
                    className="pl-10"
                  />
                </div>
                <div>
                  <Label>الفئة</Label>
                  <Select
                    value={filterCategory}
                    onValueChange={(value) => {
                      setFilterCategory(value);
                      setPage(1);
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="الكل" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">الكل</SelectItem>
                      {categories.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>المستودع</Label>
                  <Select
                    value={filterWarehouse}
                    onValueChange={(value) => {
                      setFilterWarehouse(value);
                      setPage(1);
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="الكل" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">الكل</SelectItem>
                      {warehouses.map((w) => (
                        <SelectItem key={w.id} value={w.id}>
                          {w.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant={showMissingOnly ? "default" : "outline"}
                    onClick={() => {
                      setShowMissingOnly(!showMissingOnly);
                      setPage(1);
                    }}
                    className="flex items-center gap-1"
                  >
                    <AlertCircle className="h-4 w-4" /> ناقصة فقط
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Bulk Actions */}
          {selectedIds.size > 0 && (
            <Card className="mb-4 border-yellow-500 bg-yellow-50">
              <CardContent className="p-3">
                <div className="flex flex-wrap items-center gap-4">
                  <span className="font-medium">محدد: {selectedIds.size} صنف</span>
                  <Select
                    value={bulkAction}
                    onValueChange={(value) => setBulkAction(value as typeof bulkAction)}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="إجراء" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="update_warehouse">تغيير المستودع</SelectItem>
                      <SelectItem value="update_category">تغيير الفئة</SelectItem>
                    </SelectContent>
                  </Select>
                  {bulkAction === "update_warehouse" && (
                    <Select value={bulkWarehouseId} onValueChange={setBulkWarehouseId}>
                      <SelectTrigger>
                        <SelectValue placeholder="مستودع" />
                      </SelectTrigger>
                      <SelectContent>
                        {warehouses.map((w) => (
                          <SelectItem key={w.id} value={w.id}>
                            {w.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  {bulkAction === "update_category" && (
                    <Select value={bulkCategoryId} onValueChange={setBulkCategoryId}>
                      <SelectTrigger>
                        <SelectValue placeholder="فئة" />
                      </SelectTrigger>
                      <SelectContent>
                        {categories.map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  <Button
                    onClick={bulkAction !== "none" ? bulkUpdate : undefined}
                    disabled={
                      bulkAction === "none" ||
                      (bulkAction === "update_warehouse" && !bulkWarehouseId) ||
                      (bulkAction === "update_category" && !bulkCategoryId)
                    }
                  >
                    <Save className="h-4 w-4 mr-1" /> تطبيق
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setSelectedIds(new Set());
                      setBulkAction("none");
                    }}
                  >
                    <X className="h-4 w-4" /> إلغاء
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Table */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between">
                قائمة الأصناف ({totalCount})
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={exportCSV}>
                    <Download className="h-4 w-4 mr-1" /> تصدير
                  </Button>
                </div>
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10">
                        <input
                          type="checkbox"
                          checked={
                            selectedIds.size === filteredProducts.length &&
                            filteredProducts.length > 0
                          }
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedIds(new Set(filteredProducts.map((p) => p.id)));
                            } else {
                              setSelectedIds(new Set());
                            }
                          }}
                        />
                      </TableHead>
                      <TableHead className="w-10">#</TableHead>
                      <TableHead>الصنف</TableHead>
                      <TableHead className="w-32">الكود</TableHead>
                      <TableHead className="w-32">الباركود</TableHead>
                      <TableHead className="w-24">السعر</TableHead>
                      <TableHead className="w-24">التكلفة</TableHead>
                      <TableHead className="w-24">المخزون</TableHead>
                      <TableHead className="w-28">الفئة</TableHead>
                      <TableHead className="w-28">المستودع</TableHead>
                      <TableHead className="w-36">ناقصة</TableHead>
                      <TableHead className="w-48">إجراءات</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading ? (
                      <TableRow>
                        <TableCell colSpan={12} className="text-center py-8">
                          <Loader2 className="h-8 w-8 animate-spin mx-auto" />
                        </TableCell>
                      </TableRow>
                    ) : filteredProducts.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={12} className="text-center py-8 text-muted-foreground">
                          لا توجد أصناف
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredProducts.map((p, idx) => {
                        const attrs = p.attributes as { stock?: number };
                        const stock = attrs?.stock || 0;
                        const missing = checkMissing(p);
                        const isLow = stock > 0 && stock <= (p.reorder_level || 10);
                        const isSelected = selectedIds.has(p.id);
                        return (
                          <TableRow
                            key={p.id}
                            className={cn(
                              isSelected && "bg-primary/5",
                              stock <= 0 && "bg-red-50",
                              isLow && "bg-yellow-50",
                            )}
                          >
                            <TableCell>
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={(e) => {
                                  const ns = new Set(selectedIds);
                                  if (e.target.checked) {
                                    ns.add(p.id);
                                  } else {
                                    ns.delete(p.id);
                                  }
                                  setSelectedIds(ns);
                                }}
                              />
                            </TableCell>
                            <TableCell className="font-medium">
                              {(page - 1) * pageSize + idx + 1}
                            </TableCell>
                            <TableCell className="font-medium">{p.name}</TableCell>
                            <TableCell className="font-mono text-sm">
                              {p.code || <span className="text-red-500">—</span>}
                            </TableCell>
                            <TableCell className="font-mono text-sm">
                              {p.barcode || p.custom_barcode || (
                                <span className="text-red-500">—</span>
                              )}
                            </TableCell>
                            <TableCell className="font-medium">
                              {formatNumber(p.price || 0)}
                            </TableCell>
                            <TableCell className="text-muted-foreground">
                              {formatNumber(p.cost || 0)}
                            </TableCell>
                            <TableCell
                              className={cn(
                                "font-bold",
                                stock <= 0
                                  ? "text-red-600"
                                  : isLow
                                    ? "text-orange-600"
                                    : "text-green-600",
                              )}
                            >
                              {stock}
                            </TableCell>
                            <TableCell className="text-sm">
                              {categories.find((c) => c.id === p.category_id)?.name || (
                                <span className="text-red-500">—</span>
                              )}
                            </TableCell>
                            <TableCell className="text-sm">
                              {warehouses.find((w) => w.id === p.warehouse_id)?.name || (
                                <span className="text-red-500">—</span>
                              )}
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-wrap gap-1">
                                {missing.map((m) => (
                                  <Badge key={m} variant="destructive" className="text-xs">
                                    {m}
                                  </Badge>
                                ))}
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => openEdit(p)}
                                  title="تعديل"
                                >
                                  <Edit className="h-4 w-4" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => deleteProduct(p.id)}
                                  title="حذف"
                                  className="text-red-600"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell colSpan={12} className="flex items-center justify-between">
                        <div className="text-sm text-muted-foreground">إجمالي {totalCount} صنف</div>
                        <div className="flex items-center gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setPage(currentPage - 1)}
                            disabled={currentPage === 1}
                          >
                            <ChevronLeft className="h-4 w-4" />
                          </Button>
                          <span className="px-2">
                            صفحة {currentPage} من {totalPages}
                          </span>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setPage(currentPage + 1)}
                            disabled={currentPage === totalPages}
                          >
                            <ChevronRight className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
              </div>
            </CardContent>
          </Card>
        </main>
      </div>

      {/* Edit Dialog */}
      <Dialog open={!!editingProduct} onOpenChange={(v) => !v && closeEdit()}>
        <DialogContent className="max-w-4xl max-h-[90vh]">
          <DialogHeader>
            <DialogTitle>تعديل بيانات الصنف: {editingProduct?.name}</DialogTitle>
          </DialogHeader>
          <div className="p-4">
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 max-h-[65vh] overflow-y-auto">
              {REQUIRED_FIELDS.map((field) => (
                <div
                  key={field.key}
                  className={field.required ? "border-l-2 border-red-500 pl-2" : ""}
                >
                  <Label>
                    {field.label}
                    {field.required && <span className="text-red-500 ml-1">*</span>}
                  </Label>
                  {field.key === "category_id" && (
                    <Select
                      value={editingProduct?.category_id || ""}
                      onValueChange={(v) =>
                        setEditingProduct((current) =>
                          current ? { ...current, category_id: v } : current,
                        )
                      }
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="اختر" />
                      </SelectTrigger>
                      <SelectContent>
                        {categories.map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  {field.key === "warehouse_id" && (
                    <Select
                      value={editingProduct?.warehouse_id || ""}
                      onValueChange={(v) =>
                        setEditingProduct((current) =>
                          current ? { ...current, warehouse_id: v } : current,
                        )
                      }
                    >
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
                  )}
                  {field.key === "description" && (
                    <textarea
                      value={editingProduct?.description || ""}
                      onChange={(e) =>
                        setEditingProduct((current) =>
                          current ? { ...current, description: e.target.value } : current,
                        )
                      }
                      rows={3}
                      className="w-full border rounded p-2"
                      placeholder="وصف..."
                    />
                  )}
                  {!(["category_id", "warehouse_id", "description"] as string[]).includes(
                    field.key,
                  ) && (
                    <Input
                      type={
                        [
                          "price",
                          "cost",
                          "price_wholesale",
                          "price_half",
                          "price_bulk",
                          "reorder_level",
                          "reorder_qty",
                          "pack_capacity",
                        ].includes(field.key)
                          ? "number"
                          : "text"
                      }
                      step={
                        ["price", "cost", "price_wholesale", "price_half", "price_bulk"].includes(
                          field.key,
                        )
                          ? "0.01"
                          : "1"
                      }
                      value={String(editingProduct?.[field.key] || "").valueOf()}
                      onChange={(e) =>
                        setEditingProduct((current) =>
                          current ? { ...current, [field.key]: e.target.value } : current,
                        )
                      }
                      placeholder={field.label}
                    />
                  )}
                </div>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeEdit}>
              إلغاء
            </Button>
            <Button onClick={saveProduct} disabled={isSaving}>
              {isSaving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin mr-1" />
                  جاري الحفظ...
                </>
              ) : (
                <>
                  <Save className="h-4 w-4 mr-1" />
                  حفظ
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
