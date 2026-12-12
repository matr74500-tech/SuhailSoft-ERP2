"use client";

import { matchesSearch } from "@/lib/arabic";
import { useState, useEffect, useRef, useMemo } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { cn } from "@/lib/utils";
import {
  Search,
  Keyboard,
  Zap,
  FileText,
  ShoppingCart,
  ShoppingBag,
  Users,
  Wallet,
  CreditCard,
  Boxes,
  Truck,
  ClipboardCheck,
  ArrowLeftRight,
  Receipt,
  RotateCcw,
  Settings,
  LayoutDashboard,
  BarChart,
  BookOpen,
  Calculator,
  Package,
  Tag,
  Bell,
  MoreHorizontal,
  TrendingUp,
  Calendar,
  ClipboardList,
} from "lucide-react";
import { useNavigate, useLocation } from "@tanstack/react-router";
import { useAuth } from "@/lib/use-auth";
import { pageForPath } from "@/lib/permissions";

interface CommandItemData {
  label: string;
  description: string;
  to: string;
  search?: Record<string, unknown>;
  icon: React.ReactNode;
  keywords: string[];
  shortcut?: string;
}

const COMMANDS: CommandItemData[] = [
  // Dashboard
  {
    label: "لوحة التحكم",
    description: "نظرة عامة ومقاييس",
    to: "/",
    icon: <LayoutDashboard className="h-4 w-4" />,
    keywords: ["dashboard", "الرئيسية", "مؤشرات"],
    shortcut: "G D",
  },
  {
    label: "لوحة المحاسبة",
    description: "مؤشرات مالية",
    to: "/accounting/dashboard",
    icon: <Calculator className="h-4 w-4" />,
    keywords: ["accounting", "مالي", "KPI"],
    shortcut: "G A",
  },

  // Sales
  {
    label: "نقطة البيع (POS)",
    description: "شاشة كاشير باللمس",
    to: "/sales/pos",
    icon: <ShoppingCart className="h-4 w-4" />,
    keywords: ["pos", "كاشير", "بيع", "لمس"],
    shortcut: "S P",
  },
  {
    label: "بيع سريع",
    description: "شاشة واحدة للبيع",
    to: "/sales/quick",
    icon: <Zap className="h-4 w-4" />,
    keywords: ["quick", "سريع", "فوري"],
    shortcut: "S Q",
  },
  {
    label: "فاتورة مبيعات مفصلة",
    description: "فاتورة احترافية",
    to: "/sales/invoice",
    icon: <FileText className="h-4 w-4" />,
    keywords: ["invoice", "فاتورة", "مفصلة"],
    shortcut: "S I",
  },
  {
    label: "المبيعات",
    description: "قائمة المبيعات",
    to: "/sales",
    icon: <ShoppingBag className="h-4 w-4" />,
    keywords: ["sales", "مبيعات", "قائمة"],
    shortcut: "S S",
  },

  // Customers
  {
    label: "العملاء",
    description: "إدارة العملاء",
    to: "/customers",
    icon: <Users className="h-4 w-4" />,
    keywords: ["customers", "عملاء", "زبائن"],
    shortcut: "C C",
  },
  {
    label: "سند قبض",
    description: "تحصيل من عميل",
    to: "/customers?voucher=receipt",
    icon: <Receipt className="h-4 w-4" />,
    keywords: ["receipt", "قبض", "تحصيل"],
    shortcut: "C R",
  },
  {
    label: "سند صرف",
    description: "دفع لجهة",
    to: "/customers?voucher=payment",
    icon: <CreditCard className="h-4 w-4" />,
    keywords: ["payment", "صرف", "دفع"],
    shortcut: "C P",
  },
  {
    label: "كشف حساب عميل",
    description: "بيان حركات عميل",
    to: "/accounting/customer-statement",
    icon: <FileText className="h-4 w-4" />,
    keywords: ["statement", "كشف", "حساب"],
    shortcut: "C S",
  },

  // Inventory
  {
    label: "الأصناف والمخزون",
    description: "إدارة المنتجات",
    to: "/inventory",
    icon: <Boxes className="h-4 w-4" />,
    keywords: ["inventory", "مخزون", "أصناف"],
    shortcut: "I I",
  },
  {
    label: "الجرد",
    description: "إدخال وتحديث كميات",
    to: "/stocktake",
    icon: <ClipboardCheck className="h-4 w-4" />,
    keywords: ["stocktake", "جرد", "عد"],
    shortcut: "I S",
  },
  {
    label: "طلبات التوريد",
    description: "إعادة توريد الأصناف",
    to: "/reorders",
    icon: <Truck className="h-4 w-4" />,
    keywords: ["reorder", "توريد", "طلب"],
    shortcut: "I R",
  },
  {
    label: "التحويلات",
    description: "بين المستودعات",
    to: "/transfers",
    icon: <ArrowLeftRight className="h-4 w-4" />,
    keywords: ["transfer", "تحويل", "نقل"],
    shortcut: "I T",
  },
  {
    label: "الأسعار",
    description: "إدارة شرائح الأسعار",
    to: "/prices",
    icon: <Tag className="h-4 w-4" />,
    keywords: ["prices", "أسعار", "شرائح"],
    shortcut: "I P",
  },

  // Purchases
  {
    label: "فاتورة مشتريات",
    description: "شراء من مورد",
    to: "/purchases",
    icon: <ShoppingCart className="h-4 w-4" />,
    keywords: ["purchase", "مشتريات", "شراء"],
    shortcut: "P P",
  },
  {
    label: "أوامر الشراء",
    description: "إدارة أوامر الشراء",
    to: "/purchase_orders",
    icon: <ClipboardList className="h-4 w-4" />,
    keywords: ["po", "أمر", "شراء"],
    shortcut: "P O",
  },
  {
    label: "الموردين",
    description: "إدارة الموردين",
    to: "/suppliers",
    icon: <Truck className="h-4 w-4" />,
    keywords: ["suppliers", "موردين", "مورد"],
    shortcut: "P S",
  },

  // Accounting
  {
    label: "دليل الحسابات",
    description: "شجرة الحسابات",
    to: "/accounting/accounts",
    icon: <BookOpen className="h-4 w-4" />,
    keywords: ["chart of accounts", "دليل", "حسابات"],
    shortcut: "A A",
  },
  {
    label: "قيد يومية يدوي",
    description: "إنشاء قيد محاسبي",
    to: "/accounting/journal-entry",
    icon: <FileText className="h-4 w-4" />,
    keywords: ["journal entry", "قيد", "يومية"],
    shortcut: "A J",
  },
  {
    label: "ميزان المراجعة",
    description: "أرصدة الحسابات",
    to: "/accounting/trial-balance",
    icon: <Calculator className="h-4 w-4" />,
    keywords: ["trial balance", "ميزان", "مراجعة"],
    shortcut: "A T",
  },
  {
    label: "دفتر الأستاذ",
    description: "حركات حساب",
    to: "/accounting/general-ledger",
    icon: <BookOpen className="h-4 w-4" />,
    keywords: ["ledger", "أستاذ", "دفتر"],
    shortcut: "A G",
  },
  {
    label: "قائمة المركز المالي",
    description: "الميزانية",
    to: "/accounting/balance-sheet",
    icon: <BarChart className="h-4 w-4" />,
    keywords: ["balance sheet", "ميزانية", "مركز مالي"],
    shortcut: "A B",
  },
  {
    label: "قائمة الدخل",
    description: "الأرباح والخسائر",
    to: "/accounting/income-statement",
    icon: <TrendingUp className="h-4 w-4" />,
    keywords: ["income", "دخل", "أرباح"],
    shortcut: "A I",
  },
  {
    label: "التدفقات النقدية",
    description: "كاش فلو",
    to: "/accounting/cash-flow",
    icon: <ArrowLeftRight className="h-4 w-4" />,
    keywords: ["cash flow", "تدفقات", "نقدية"],
    shortcut: "A C",
  },
  {
    label: "أعمار الديون",
    description: "تقادم الذمم",
    to: "/accounting/aging",
    icon: <Calendar className="h-4 w-4" />,
    keywords: ["aging", "أعمار", "ديون"],
    shortcut: "A A",
  },
  {
    label: "إقرار ضريبة القيمة المضافة",
    description: "VAT Return",
    to: "/accounting/vat-return",
    icon: <Calculator className="h-4 w-4" />,
    keywords: ["vat", "ضريبة", "إقرار"],
    shortcut: "A V",
  },
  {
    label: "أكواد الضرائب",
    description: "إدارة الضرائب",
    to: "/accounting/tax-codes",
    icon: <Tag className="h-4 w-4" />,
    keywords: ["tax codes", "أكواد", "ضرائب"],
    shortcut: "A X",
  },

  // Settings
  {
    label: "الإعدادات",
    description: "إعدادات النظام",
    to: "/settings",
    icon: <Settings className="h-4 w-4" />,
    keywords: ["settings", "إعدادات", "تكوين"],
    shortcut: "G S",
  },
  {
    label: "المستخدمين",
    description: "إدارة المستخدمين",
    to: "/users",
    icon: <Users className="h-4 w-4" />,
    keywords: ["users", "مستخدمين", "صلاحيات"],
    shortcut: "G U",
  },
];

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { canPage } = useAuth();
  const inputRef = useRef<HTMLInputElement>(null);

  const filteredCommands = useMemo(
    () => COMMANDS.filter((cmd) => canPage(pageForPath(cmd.to))),
    [canPage],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey) {
        if (e.key === "k" || e.key === "K") {
          e.preventDefault();
          setOpen(true);
        }
        if (e.key === "/") {
          if (!isTypingTarget(e.target)) {
            e.preventDefault();
            setOpen(true);
          }
        }
      }
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [open]);

  if (!open) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>التنقل السريع</DialogTitle>
        </DialogHeader>
        <Command
          className="w-full max-w-2xl"
          filter={(value, search, keywords) =>
            matchesSearch([value, ...(keywords ?? [])], search) ? 1 : 0
          }
        >
          <CommandInput ref={inputRef} placeholder="ابحث عن صفحة أو إجراء…" className="text-lg" />
          <CommandList>
            <CommandEmpty>لا توجد نتائج</CommandEmpty>
            <CommandGroup heading="التنقل السريع">
              {filteredCommands.map((cmd) => (
                <CommandItem
                  key={cmd.to}
                  value={cmd.to}
                  keywords={[cmd.label, cmd.description, cmd.shortcut ?? ""]}
                  onSelect={() => {
                    navigate({ to: cmd.to as never, search: (cmd.search || {}) as never });
                    setOpen(false);
                  }}
                  className="py-3"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center">
                      {cmd.icon}
                    </div>
                    <div className="flex-1 text-right">
                      <div className="font-medium">{cmd.label}</div>
                      <div className="text-xs text-muted-foreground">{cmd.description}</div>
                    </div>
                    {cmd.shortcut && (
                      <kbd className="px-2 py-1 text-xs bg-muted rounded font-mono">
                        {cmd.shortcut}
                      </kbd>
                    )}
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}
