import { useAuth } from "@/lib/use-auth";
import { useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Package, Search } from "lucide-react";
import { useInventory } from "@/hooks/use-inventory";
import {
  exactProductIdentifier,
  indexSearchFields,
  productSearchFields,
  rankSearchIndex,
} from "@/lib/arabic";
import { BarcodeScanner } from "@/components/BarcodeScanner";
import { Dialog, DialogContent, DialogTitle, DialogHeader } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const ALL = "__all";
const LIMIT = 20;

/** Quick product lookup by name, code or barcode, available from every screen. */
export function GlobalSearch({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { canField } = useAuth();
  const { products, warehouses, categories, qty } = useInventory();
  const canSeeQuantity = canField("quantity");
  const [q, setQ] = useState("");
  const [category, setCategory] = useState(ALL);
  const [warehouse, setWarehouse] = useState(ALL);
  const [availableOnly, setAvailableOnly] = useState(false);
  const navigate = useNavigate();
  const activeWarehouse = canSeeQuantity && warehouse !== ALL ? warehouse : undefined;
  const filterActive =
    category !== ALL || activeWarehouse !== undefined || (canSeeQuantity && availableOnly);
  const index = useMemo(() => indexSearchFields(products, productSearchFields), [products]);
  const matches = useMemo(() => {
    if (!q.trim() && !filterActive) return [];
    return rankSearchIndex(
      index.filter(
        ({ item }) =>
          (category === ALL || item.category_id === category) &&
          (!activeWarehouse ||
            item.warehouse_id === activeWarehouse ||
            qty(item.id, activeWarehouse) > 0) &&
          (!canSeeQuantity || !availableOnly || qty(item.id, activeWarehouse) > 0),
      ),
      q,
      exactProductIdentifier,
    );
  }, [index, q, filterActive, category, activeWarehouse, qty, canSeeQuantity, availableOnly]);
  const list = matches.slice(0, LIMIT);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="max-w-xl">
        <DialogHeader>
          <DialogTitle>بحث سريع عن صنف</DialogTitle>
        </DialogHeader>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              autoFocus
              className="pr-10 h-11"
              aria-label="بحث عن صنف"
              placeholder="اسم، كود، باركود أو موديل…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <BarcodeScanner onDetected={setQ} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger aria-label="الفئة" className="min-w-36 flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>كل الفئات</SelectItem>
              {categories.map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  {entry.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {canSeeQuantity && (
            <>
              <Select value={warehouse} onValueChange={setWarehouse}>
                <SelectTrigger aria-label="المستودع" className="min-w-36 flex-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>كل المستودعات</SelectItem>
                  {warehouses.map((entry) => (
                    <SelectItem key={entry.id} value={entry.id}>
                      {entry.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <label className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={availableOnly}
                  onChange={(event) => setAvailableOnly(event.target.checked)}
                />
                المتوفر فقط
              </label>
            </>
          )}
          {(q || filterActive) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setQ("");
                setCategory(ALL);
                setWarehouse(ALL);
                setAvailableOnly(false);
              }}
            >
              مسح البحث والفلاتر
            </Button>
          )}
        </div>
        <p className="text-sm text-muted-foreground" role="status">
          {q.trim() || filterActive
            ? `النتائج: ${matches.length}${matches.length > LIMIT ? ` · عرض أول ${LIMIT}` : ""}`
            : "اكتب كلمة بحث أو اختر فلترًا."}
        </p>
        <div className="max-h-[60vh] overflow-y-auto divide-y">
          {list.map((p) => (
            <Button
              variant="ghost"
              key={p.id}
              className="w-full h-auto min-h-14 flex items-center gap-3 p-2.5 text-right hover:bg-accent rounded-md"
              onClick={() => {
                onOpenChange(false);
                navigate({ to: "/inventory", search: { q: p.code ?? p.name } });
              }}
            >
              {p.image_url ? (
                <img src={p.image_url} alt="" className="size-10 rounded object-cover" />
              ) : (
                <Package className="size-10 p-2 text-muted-foreground" />
              )}
              <div className="flex-1">
                <div className="font-medium text-sm">{p.name}</div>
                <div className="text-xs text-muted-foreground">
                  {[p.code, p.model_no].filter(Boolean).join(" · ")}
                  {canSeeQuantity && (
                    <div>
                      {warehouses
                        .filter((w) => !activeWarehouse || w.id === activeWarehouse)
                        .map((w) => `${w.name}: ${qty(p.id, w.id)}`)
                        .join(" · ")}
                    </div>
                  )}
                </div>
              </div>
              {canField("price") && <div className="text-sm font-bold">{Number(p.price)}</div>}
            </Button>
          ))}
          {(q.trim() || filterActive) && !list.length && (
            <div className="p-6 text-center text-sm text-muted-foreground">لا توجد نتائج</div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
