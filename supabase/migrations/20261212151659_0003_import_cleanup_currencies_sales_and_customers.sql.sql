/*
# Import cleanup, currencies, sales, and customers

1. New Functions
- `admin_purge(scope, warehouse)`: admin-only cleanup of stock, purchases, movements, backups, and optionally all master data
- `save_customer`, `archive_customer`: customer management with permission checks
2. New Tables
- `currencies` (seeded YER/SAR/USD, single base currency), `exchange_rates` (seeded defaults)
- `customers` (cash/credit/wholesale types with credit limits and balances)
- `sales_invoices`, `sales_items`: sales documents with multi-currency support
- `vouchers`: receipt/payment vouchers
- `cash_transactions`: drawer-impacting transactions
- `daily_cash_closings`: per-date per-currency cash counts
3. Modified Tables
- `app_settings`: adds inactive_customer_days
4. Security
- RLS on all new tables with page/action permission-scoped read policies
- `employee_can` and `visible_products` updated to include sales, customers, cash, reports pages
- Customer and purge functions restricted to authenticated with permission checks
*/
CREATE FUNCTION public.admin_purge(_scope text, _warehouse uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(),'admin') THEN RAISE EXCEPTION 'هذه العملية للمدير فقط'; END IF;
  IF _scope IN ('warehouse','warehouse_remove') THEN
    IF _warehouse IS NULL THEN RAISE EXCEPTION 'اختر المستودع'; END IF;
    DELETE FROM public.shelf_stock WHERE warehouse_id=_warehouse;
    DELETE FROM public.stock_minimums WHERE warehouse_id=_warehouse;
    DELETE FROM public.stock_movements WHERE warehouse_id=_warehouse;
    DELETE FROM public.reorder_requests WHERE warehouse_id=_warehouse;
    DELETE FROM public.purchase_items WHERE invoice_id IN (SELECT id FROM public.purchase_invoices WHERE warehouse_id=_warehouse);
    DELETE FROM public.purchase_invoices WHERE warehouse_id=_warehouse;
    DELETE FROM public.stock WHERE warehouse_id=_warehouse;
    IF _scope = 'warehouse_remove' THEN
      UPDATE public.products SET warehouse_id=NULL WHERE warehouse_id=_warehouse;
      DELETE FROM public.warehouses WHERE id=_warehouse;
    END IF;
  ELSIF _scope = 'movements' THEN
    DELETE FROM public.stock_movements WHERE id IS NOT NULL;
  ELSIF _scope = 'purchases' THEN
    DELETE FROM public.purchase_items WHERE id IS NOT NULL;
    DELETE FROM public.purchase_invoices WHERE id IS NOT NULL;
  ELSIF _scope = 'reorders' THEN
    DELETE FROM public.reorder_requests WHERE id IS NOT NULL;
  ELSIF _scope = 'backups' THEN
    DELETE FROM public.backups WHERE id IS NOT NULL;
  ELSIF _scope = 'stock' THEN
    DELETE FROM public.shelf_stock WHERE product_id IS NOT NULL;
    DELETE FROM public.reorder_requests WHERE id IS NOT NULL;
    DELETE FROM public.stock_movements WHERE id IS NOT NULL;
    DELETE FROM public.stock WHERE product_id IS NOT NULL;
  ELSIF _scope IN ('products','all') THEN
    DELETE FROM public.shelf_stock WHERE product_id IS NOT NULL;
    DELETE FROM public.stock_minimums WHERE product_id IS NOT NULL;
    DELETE FROM public.reorder_requests WHERE id IS NOT NULL;
    DELETE FROM public.stock_movements WHERE id IS NOT NULL;
    DELETE FROM public.purchase_items WHERE id IS NOT NULL;
    DELETE FROM public.purchase_invoices WHERE id IS NOT NULL;
    DELETE FROM public.stock WHERE product_id IS NOT NULL;
    DELETE FROM public.products WHERE id IS NOT NULL;
    IF _scope = 'all' THEN
      DELETE FROM public.backups WHERE id IS NOT NULL;
      DELETE FROM public.custom_fields WHERE id IS NOT NULL;
      DELETE FROM public.units WHERE id IS NOT NULL;
      DELETE FROM public.categories WHERE id IS NOT NULL;
      DELETE FROM public.warehouses WHERE id IS NOT NULL;
    ELSE
      UPDATE public.categories SET next_seq=1 WHERE id IS NOT NULL;
    END IF;
  ELSE
    RAISE EXCEPTION 'نوع حذف غير معروف';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.admin_purge(text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_purge(text,uuid) TO authenticated;

CREATE TABLE public.currencies (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z]{3,8}$'),
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  is_base boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX currencies_single_base ON public.currencies (is_base) WHERE is_base;

INSERT INTO public.currencies (code, name, is_base) VALUES
  ('YER', 'ريال يمني', true),
  ('SAR', 'ريال سعودي', false),
  ('USD', 'دولار أمريكي', false)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE public.exchange_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  currency_code text NOT NULL REFERENCES public.currencies(code) ON DELETE CASCADE,
  rate_to_yer numeric NOT NULL CHECK (rate_to_yer > 0),
  effective_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX exchange_rates_latest ON public.exchange_rates (currency_code, effective_at DESC);

INSERT INTO public.exchange_rates (currency_code, rate_to_yer) VALUES
  ('YER', 1),
  ('SAR', 140),
  ('USD', 532);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.currencies, public.exchange_rates TO authenticated;
GRANT ALL ON public.currencies, public.exchange_rates TO service_role;

ALTER TABLE public.currencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exchange_rates ENABLE ROW LEVEL SECURITY;

CREATE POLICY "read currencies" ON public.currencies FOR SELECT TO authenticated USING ((select auth.uid()) IS NOT NULL);
CREATE POLICY "admin manage currencies" ON public.currencies FOR ALL TO authenticated
  USING ((select public.has_role((select auth.uid()), 'admin'))) WITH CHECK ((select public.has_role((select auth.uid()), 'admin')));
CREATE POLICY "read exchange rates" ON public.exchange_rates FOR SELECT TO authenticated USING ((select auth.uid()) IS NOT NULL);
CREATE POLICY "admin add exchange rates" ON public.exchange_rates FOR INSERT TO authenticated
  WITH CHECK ((select public.has_role((select auth.uid()), 'admin')) AND (created_by IS NULL OR created_by = (select auth.uid())));
CREATE POLICY "admin edit exchange rates" ON public.exchange_rates FOR UPDATE TO authenticated
  USING ((select public.has_role((select auth.uid()), 'admin'))) WITH CHECK ((select public.has_role((select auth.uid()), 'admin')));
CREATE POLICY "admin delete exchange rates" ON public.exchange_rates FOR DELETE TO authenticated
  USING ((select public.has_role((select auth.uid()), 'admin')));

ALTER PUBLICATION supabase_realtime ADD TABLE public.currencies, public.exchange_rates;

ALTER TABLE public.app_settings
  ADD COLUMN inactive_customer_days integer
  CHECK (inactive_customer_days IS NULL OR inactive_customer_days > 0);

CREATE TABLE public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  secondary_phone text,
  address text NOT NULL DEFAULT '',
  customer_type text NOT NULL DEFAULT 'cash' CHECK (customer_type IN ('cash', 'credit', 'wholesale')),
  credit_limit_yer numeric NOT NULL DEFAULT 0 CHECK (credit_limit_yer >= 0),
  balance_yer numeric NOT NULL DEFAULT 0,
  inactive_alert_enabled boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  last_sale_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customers_active_name ON public.customers (active, name);

CREATE TABLE public.sales_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'posted', 'cancelled')),
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name text,
  warehouse_id uuid NOT NULL REFERENCES public.warehouses(id),
  currency_code text NOT NULL REFERENCES public.currencies(code),
  exchange_rate_to_yer numeric NOT NULL CHECK (exchange_rate_to_yer > 0),
  payment_method text NOT NULL DEFAULT 'نقدي',
  affects_drawer boolean NOT NULL DEFAULT true,
  paid_amount numeric NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  subtotal_yer numeric NOT NULL DEFAULT 0 CHECK (subtotal_yer >= 0),
  discount_yer numeric NOT NULL DEFAULT 0 CHECK (discount_yer >= 0),
  tax_yer numeric NOT NULL DEFAULT 0 CHECK (tax_yer >= 0),
  total_yer numeric NOT NULL DEFAULT 0 CHECK (total_yer >= 0),
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  posted_at timestamptz
);
CREATE INDEX sales_invoices_posted_date ON public.sales_invoices (posted_at DESC) WHERE status = 'posted';
CREATE INDEX sales_invoices_customer ON public.sales_invoices (customer_id, posted_at DESC);

CREATE TABLE public.sales_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.sales_invoices(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity numeric NOT NULL CHECK (quantity > 0),
  unit_price_yer numeric NOT NULL CHECK (unit_price_yer >= 0),
  price_tier text NOT NULL DEFAULT 'price',
  total_yer numeric NOT NULL CHECK (total_yer >= 0)
);
CREATE INDEX sales_items_invoice ON public.sales_items (invoice_id);

CREATE TABLE public.vouchers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE,
  kind text NOT NULL CHECK (kind IN ('receipt', 'payment')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'posted', 'cancelled')),
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  payee text,
  category text NOT NULL DEFAULT 'عام',
  amount numeric NOT NULL CHECK (amount > 0),
  currency_code text NOT NULL REFERENCES public.currencies(code),
  exchange_rate_to_yer numeric NOT NULL CHECK (exchange_rate_to_yer > 0),
  payment_method text NOT NULL DEFAULT 'نقدي',
  affects_drawer boolean NOT NULL DEFAULT true,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  posted_at timestamptz
);
CREATE INDEX vouchers_posted_date ON public.vouchers (posted_at DESC) WHERE status = 'posted';

CREATE TABLE public.cash_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type text NOT NULL CHECK (source_type IN ('sale', 'voucher')),
  source_id uuid NOT NULL,
  currency_code text NOT NULL REFERENCES public.currencies(code),
  amount numeric NOT NULL CHECK (amount <> 0),
  rate_to_yer numeric NOT NULL CHECK (rate_to_yer > 0),
  payment_method text NOT NULL,
  affects_drawer boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_type, source_id)
);
CREATE INDEX cash_transactions_date_currency ON public.cash_transactions (created_at, currency_code) WHERE affects_drawer;

CREATE TABLE public.daily_cash_closings (
  business_date date NOT NULL,
  currency_code text NOT NULL REFERENCES public.currencies(code),
  opening_amount numeric NOT NULL CHECK (opening_amount >= 0),
  expected_amount numeric NOT NULL,
  counted_amount numeric NOT NULL CHECK (counted_amount >= 0),
  difference numeric NOT NULL,
  notes text,
  closed_by uuid,
  closed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_date, currency_code)
);

GRANT SELECT ON public.customers, public.sales_invoices, public.sales_items, public.vouchers,
  public.cash_transactions, public.daily_cash_closings TO authenticated;
GRANT ALL ON public.customers, public.sales_invoices, public.sales_items, public.vouchers,
  public.cash_transactions, public.daily_cash_closings TO service_role;

ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vouchers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_cash_closings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "read customers" ON public.customers FOR SELECT TO authenticated USING (public.employee_can(auth.uid(), 'pages', 'customers'));
CREATE POLICY "read sales invoices" ON public.sales_invoices FOR SELECT TO authenticated USING (public.employee_can(auth.uid(), 'pages', 'sales'));
CREATE POLICY "read sales items" ON public.sales_items FOR SELECT TO authenticated USING (public.employee_can(auth.uid(), 'pages', 'sales'));
CREATE POLICY "read sales data in reports" ON public.sales_invoices FOR SELECT TO authenticated
  USING (public.employee_can(auth.uid(), 'pages', 'reports') AND public.employee_can(auth.uid(), 'actions', 'reports.view'));
CREATE POLICY "read sales items in reports" ON public.sales_items FOR SELECT TO authenticated
  USING (public.employee_can(auth.uid(), 'pages', 'reports') AND public.employee_can(auth.uid(), 'actions', 'reports.view'));
CREATE POLICY "read stock movements in reports" ON public.stock_movements FOR SELECT TO authenticated
  USING (public.employee_can(auth.uid(), 'pages', 'reports') AND public.employee_can(auth.uid(), 'actions', 'reports.view') AND public.employee_can(auth.uid(), 'fields', 'quantity'));
CREATE POLICY "read vouchers" ON public.vouchers FOR SELECT TO authenticated
  USING (public.employee_can(auth.uid(), 'pages', 'cash') OR public.employee_can(auth.uid(), 'pages', 'customers'));
CREATE POLICY "read cash transactions" ON public.cash_transactions FOR SELECT TO authenticated
  USING (public.employee_can(auth.uid(), 'pages', 'cash') OR public.employee_can(auth.uid(), 'pages', 'reports'));
CREATE POLICY "read daily cash closings" ON public.daily_cash_closings FOR SELECT TO authenticated
  USING (public.employee_can(auth.uid(), 'pages', 'cash') OR public.employee_can(auth.uid(), 'pages', 'reports'));

ALTER PUBLICATION supabase_realtime ADD TABLE public.customers, public.sales_invoices, public.vouchers,
  public.cash_transactions, public.daily_cash_closings;

CREATE OR REPLACE FUNCTION public.employee_can(_user_id uuid, _kind text, _key text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE cfg public.employee_permissions; manager boolean;
BEGIN
  IF _user_id IS NULL THEN RETURN false; END IF;
  IF public.has_role(_user_id, 'admin') THEN RETURN true; END IF;
  SELECT * INTO cfg FROM public.employee_permissions WHERE user_id = _user_id;
  IF FOUND THEN
    RETURN CASE _kind
      WHEN 'pages' THEN _key = ANY(cfg.pages)
      WHEN 'actions' THEN _key = ANY(cfg.actions)
      WHEN 'fields' THEN _key = ANY(cfg.fields)
      ELSE false
    END;
  END IF;
  manager := public.has_role(_user_id, 'storekeeper');
  IF _kind = 'fields' THEN RETURN true; END IF;
  IF _kind = 'pages' THEN
    RETURN _key = ANY(CASE WHEN manager
      THEN ARRAY['dashboard','inventory','purchases','prices','alerts','labels','catalog','stocktake','transfers','reorders','settings','sales','customers','cash','reports','suppliers','purchase_orders']
      ELSE ARRAY['dashboard','inventory','alerts','labels','catalog','sales','customers','cash']
    END);
  END IF;
  IF _kind = 'actions' THEN
    RETURN _key = ANY(CASE WHEN manager
      THEN ARRAY['inventory.create','inventory.edit','inventory.import','inventory.export','prices.update','purchases.post','stocktake.adjust','transfers.post','reorders.receive','settings.manage','catalog.print','labels.print','sales.draft','sales.post','sales.override_price','customers.manage','cash.manage','cash.close','reports.view','suppliers.manage','purchase_orders.manage']
      ELSE ARRAY['inventory.export','catalog.print','labels.print','sales.draft','sales.post','customers.manage','cash.manage']
    END);
  END IF;
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION public.visible_products()
RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'غير مصرح'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM unnest(ARRAY['inventory','sales','reports','dashboard','prices','purchases','purchase_orders','suppliers','stocktake','transfers','reorders','catalog','labels','alerts','settings']) x
    WHERE public.employee_can(auth.uid(),'pages',x)
  ) THEN RETURN; END IF;
  RETURN QUERY
    SELECT (
      SELECT jsonb_object_agg(e.key,
        CASE
          WHEN e.key IN ('id','created_at','updated_at') OR public.employee_can(auth.uid(),'fields',e.key)
          THEN CASE
            WHEN e.key='attributes'
              AND EXISTS(SELECT 1 FROM public.employee_permissions WHERE user_id=auth.uid())
              AND NOT public.has_role(auth.uid(),'admin')
            THEN coalesce(
              (SELECT jsonb_object_agg(a.key,a.value) FROM jsonb_each(e.value) a
                WHERE public.employee_can(auth.uid(),'fields','attribute:'||a.key)),
              '{}'::jsonb
            )
            ELSE e.value
          END
          ELSE 'null'::jsonb
        END
      )
      FROM jsonb_each(to_jsonb(p)) e
    )
    FROM public.products p ORDER BY p.name;
END $$;

CREATE OR REPLACE FUNCTION public.save_customer(
  _id uuid, _name text, _phone text, _secondary_phone text, _address text,
  _customer_type text, _credit_limit_yer numeric, _inactive_alert_enabled boolean
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE customer_id uuid;
BEGIN
  IF NOT public.employee_can(auth.uid(), 'pages', 'customers')
    OR NOT public.employee_can(auth.uid(), 'actions', 'customers.manage') THEN
    RAISE EXCEPTION 'غير مصرح بإدارة العملاء';
  END IF;
  IF nullif(btrim(_name), '') IS NULL OR _customer_type NOT IN ('cash','credit','wholesale')
    OR _credit_limit_yer < 0 THEN
    RAISE EXCEPTION 'بيانات العميل غير صالحة';
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.customers (name, phone, secondary_phone, address, customer_type, credit_limit_yer, inactive_alert_enabled)
    VALUES (btrim(_name), btrim(coalesce(_phone,'')), nullif(btrim(_secondary_phone),''), btrim(coalesce(_address,'')), _customer_type, _credit_limit_yer, coalesce(_inactive_alert_enabled,true))
    RETURNING id INTO customer_id;
  ELSE
    UPDATE public.customers SET name=btrim(_name), phone=btrim(coalesce(_phone,'')),
      secondary_phone=nullif(btrim(_secondary_phone),''), address=btrim(coalesce(_address,'')),
      customer_type=_customer_type, credit_limit_yer=_credit_limit_yer,
      inactive_alert_enabled=coalesce(_inactive_alert_enabled,true), updated_at=now()
    WHERE id=_id AND active RETURNING id INTO customer_id;
    IF customer_id IS NULL THEN RAISE EXCEPTION 'العميل غير موجود أو غير نشط'; END IF;
  END IF;
  RETURN customer_id;
END $$;

CREATE OR REPLACE FUNCTION public.archive_customer(_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.employee_can(auth.uid(), 'pages', 'customers')
    OR NOT public.employee_can(auth.uid(), 'actions', 'customers.manage') THEN
    RAISE EXCEPTION 'غير مصرح بإدارة العملاء';
  END IF;
  UPDATE public.customers SET active=false, updated_at=now() WHERE id=_id AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'العميل غير موجود'; END IF;
END $$;

REVOKE ALL ON FUNCTION public.save_customer(uuid,text,text,text,text,text,numeric,boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.archive_customer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_customer(uuid,text,text,text,text,text,numeric,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.archive_customer(uuid) TO authenticated;
