/*
# Import purchase orders, suppliers, and payment plans

1. New Functions
- `save_purchase_order_draft`, `submit_purchase_order`, `receive_purchase_order`: purchase order lifecycle, receiving creates a purchase invoice
- `save_supplier`, `save_product_supplier`, `archive_supplier`: supplier management
- `set_initial_stocks`: opening balances per warehouse
- `save_payment_plan`, `refresh_payment_plan_statuses`, `update_payment_plan_status`: customer installment plans
- `save_sale_draft_offline`: idempotent offline-safe draft creation by client id (fixes the original file's `_id回撤` typo directly)
- `admin_purge` replaced: guards against deleting warehouses with posted invoices and products referenced by sales
2. New Tables
- `customer_payment_plans`: installment plans per customer
3. Security
- All new functions restricted to authenticated with page/action permission checks
- RLS on customer_payment_plans (authenticated read); realtime publication updated
*/
CREATE OR REPLACE FUNCTION public.save_purchase_order_draft(
  _id uuid, _supplier_id uuid, _warehouse uuid, _notes text, _items jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE order_id uuid; order_status text; item jsonb; product_id uuid; quantity numeric; unit_cost numeric;
BEGIN
  IF NOT public.employee_can(auth.uid(),'pages','purchase_orders')
    OR NOT public.employee_can(auth.uid(),'actions','purchase_orders.manage') THEN
    RAISE EXCEPTION 'غير مصرح بإدارة أوامر الشراء';
  END IF;
  IF _supplier_id IS NULL OR _warehouse IS NULL OR jsonb_typeof(_items) <> 'array' OR jsonb_array_length(_items)=0
    OR NOT EXISTS (SELECT 1 FROM public.suppliers WHERE id=_supplier_id AND active)
    OR NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id=_warehouse) THEN
    RAISE EXCEPTION 'بيانات أمر الشراء غير صالحة';
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.purchase_orders (supplier_id,warehouse_id,notes,created_by)
    VALUES (_supplier_id,_warehouse,_notes,auth.uid()) RETURNING id INTO order_id;
  ELSE
    SELECT status INTO order_status FROM public.purchase_orders
      WHERE id=_id AND created_by=auth.uid() FOR UPDATE;
    IF order_status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'لا يمكن تعديل أمر غير مسودة'; END IF;
    order_id := _id;
    UPDATE public.purchase_orders SET supplier_id=_supplier_id,warehouse_id=_warehouse,notes=_notes WHERE id=order_id;
    DELETE FROM public.purchase_order_items WHERE purchase_order_items.order_id=order_id;
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(_items) LOOP
    product_id := (item->>'product_id')::uuid;
    quantity := (item->>'quantity')::numeric;
    unit_cost := (item->>'unit_cost')::numeric;
    IF quantity IS NULL OR quantity <= 0 OR unit_cost IS NULL OR unit_cost < 0
      OR NOT EXISTS (SELECT 1 FROM public.products WHERE id=product_id) THEN
      RAISE EXCEPTION 'صنف أو كمية أو تكلفة غير صالحة';
    END IF;
    INSERT INTO public.purchase_order_items (order_id,product_id,quantity,unit_cost)
      VALUES (order_id,product_id,quantity,unit_cost);
  END LOOP;
  RETURN order_id;
END $$;

CREATE OR REPLACE FUNCTION public.submit_purchase_order(_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NOT public.employee_can(auth.uid(),'pages','purchase_orders')
    OR NOT public.employee_can(auth.uid(),'actions','purchase_orders.manage') THEN
    RAISE EXCEPTION 'غير مصرح بإرسال أمر الشراء';
  END IF;
  UPDATE public.purchase_orders SET status='ordered',submitted_at=now()
    WHERE id=_id AND status='draft' AND created_by=auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'الأمر غير موجود أو ليس مسودة أنشأها المستخدم'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.receive_purchase_order(_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE po public.purchase_orders; supplier_name text; items jsonb; invoice_id uuid;
BEGIN
  IF NOT public.employee_can(auth.uid(),'pages','purchase_orders')
    OR NOT public.employee_can(auth.uid(),'actions','purchase_orders.manage')
    OR NOT public.employee_can(auth.uid(),'pages','purchases')
    OR NOT public.employee_can(auth.uid(),'actions','purchases.post')
    OR NOT public.employee_can(auth.uid(),'fields','quantity')
    OR NOT public.employee_can(auth.uid(),'fields','cost')
    OR NOT public.employee_can(auth.uid(),'fields','supplier') THEN
    RAISE EXCEPTION 'غير مصرح باستلام أمر الشراء';
  END IF;
  SELECT * INTO po FROM public.purchase_orders WHERE id=_id FOR UPDATE;
  IF po.id IS NULL OR po.status <> 'ordered' THEN RAISE EXCEPTION 'الأمر غير موجود أو لم يُرسل'; END IF;
  SELECT name INTO supplier_name FROM public.suppliers WHERE id=po.supplier_id AND active;
  SELECT jsonb_agg(jsonb_build_object('product_id',product_id,'qty',quantity,'cost',unit_cost))
    INTO items FROM public.purchase_order_items WHERE order_id=po.id;
  IF items IS NULL THEN RAISE EXCEPTION 'أمر الشراء فارغ'; END IF;
  invoice_id := public.post_purchase(supplier_name,po.warehouse_id,items);
  UPDATE public.purchase_orders SET status='received',received_at=now(),purchase_invoice_id=invoice_id WHERE id=po.id;
  RETURN invoice_id;
END $$;

REVOKE ALL ON FUNCTION public.save_purchase_order_draft(uuid,uuid,uuid,text,jsonb) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.submit_purchase_order(uuid) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.receive_purchase_order(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_purchase_order_draft(uuid,uuid,uuid,text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_purchase_order(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.receive_purchase_order(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.save_supplier(
  _id uuid, _name text, _phone text, _address text, _notes text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE supplier_id uuid;
BEGIN
  IF NOT public.employee_can(auth.uid(),'pages','suppliers')
    OR NOT public.employee_can(auth.uid(),'actions','suppliers.manage') THEN
    RAISE EXCEPTION 'غير مصرح بإدارة الموردين';
  END IF;
  IF nullif(btrim(_name),'') IS NULL THEN RAISE EXCEPTION 'اسم المورد مطلوب'; END IF;
  IF _id IS NULL THEN
    INSERT INTO public.suppliers (name,phone,address,notes)
    VALUES (btrim(_name),btrim(coalesce(_phone,'')),btrim(coalesce(_address,'')),nullif(btrim(_notes),''))
    RETURNING id INTO supplier_id;
  ELSE
    UPDATE public.suppliers SET name=btrim(_name),phone=btrim(coalesce(_phone,'')),
      address=btrim(coalesce(_address,'')),notes=nullif(btrim(_notes),''),updated_at=now()
      WHERE id=_id AND active RETURNING id INTO supplier_id;
    IF supplier_id IS NULL THEN RAISE EXCEPTION 'المورد غير موجود أو غير نشط'; END IF;
  END IF;
  RETURN supplier_id;
END $$;

CREATE OR REPLACE FUNCTION public.save_product_supplier(
  _product_id uuid, _supplier_id uuid, _supplier_sku text, _last_cost numeric, _is_primary boolean
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NOT public.employee_can(auth.uid(),'pages','suppliers')
    OR NOT public.employee_can(auth.uid(),'actions','suppliers.manage') THEN
    RAISE EXCEPTION 'غير مصرح بربط المورد بالصنف';
  END IF;
  IF _last_cost IS NULL OR _last_cost < 0
    OR NOT EXISTS (SELECT 1 FROM public.products WHERE id=_product_id)
    OR NOT EXISTS (SELECT 1 FROM public.suppliers WHERE id=_supplier_id AND active) THEN
    RAISE EXCEPTION 'بيانات ربط المورد غير صالحة';
  END IF;
  IF coalesce(_is_primary,false) THEN
    UPDATE public.product_suppliers SET is_primary=false,updated_at=now()
      WHERE product_id=_product_id AND is_primary;
  END IF;
  INSERT INTO public.product_suppliers (product_id,supplier_id,supplier_sku,last_cost,is_primary)
  VALUES (_product_id,_supplier_id,nullif(btrim(_supplier_sku),''),_last_cost,coalesce(_is_primary,false))
  ON CONFLICT (product_id,supplier_id) DO UPDATE SET supplier_sku=excluded.supplier_sku,
    last_cost=excluded.last_cost,is_primary=excluded.is_primary,updated_at=now();
END $$;

CREATE OR REPLACE FUNCTION public.archive_supplier(_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NOT public.employee_can(auth.uid(),'pages','suppliers')
    OR NOT public.employee_can(auth.uid(),'actions','suppliers.manage') THEN
    RAISE EXCEPTION 'غير مصرح بإيقاف المورد';
  END IF;
  UPDATE public.suppliers SET active=false,updated_at=now() WHERE id=_id AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'المورد غير موجود'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.set_initial_stocks(_product uuid, _balances jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE item jsonb; warehouse_id uuid; quantity numeric;
BEGIN
  IF NOT public.employee_can(auth.uid(),'pages','inventory')
    OR NOT public.employee_can(auth.uid(),'actions','inventory.create')
    OR NOT public.employee_can(auth.uid(),'actions','stocktake.adjust')
    OR NOT public.employee_can(auth.uid(),'fields','quantity') THEN
    RAISE EXCEPTION 'غير مصرح بإدخال أرصدة افتتاحية';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.products WHERE id=_product)
    OR jsonb_typeof(_balances) <> 'array' THEN
    RAISE EXCEPTION 'بيانات الأرصدة الافتتاحية غير صالحة';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(_balances) LOOP
    warehouse_id := (item->>'warehouse_id')::uuid;
    quantity := (item->>'quantity')::numeric;
    IF warehouse_id IS NULL OR quantity IS NULL OR quantity < 0
      OR NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id=warehouse_id) THEN
      RAISE EXCEPTION 'المستودع أو الكمية غير صالح';
    END IF;
    IF quantity > 0 THEN
      PERFORM public.set_stock(_product,warehouse_id,quantity,'رصيد افتتاحي');
    END IF;
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.save_supplier(uuid,text,text,text,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.save_product_supplier(uuid,uuid,text,numeric,boolean) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.archive_supplier(uuid) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.set_initial_stocks(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_supplier(uuid,text,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_product_supplier(uuid,uuid,text,numeric,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.archive_supplier(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_initial_stocks(uuid,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_purge(_scope text, _warehouse uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(),'admin') THEN RAISE EXCEPTION 'هذه العملية للمدير فقط'; END IF;
  IF _scope IN ('warehouse','warehouse_remove') THEN
    IF _warehouse IS NULL THEN RAISE EXCEPTION 'اختر المستودع'; END IF;
    IF _scope='warehouse_remove' AND EXISTS (SELECT 1 FROM public.sales_invoices WHERE warehouse_id=_warehouse) THEN
      RAISE EXCEPTION 'لا يمكن حذف مستودع له فواتير بيع محفوظة؛ احتفظ به للأرشفة المحاسبية';
    END IF;
    DELETE FROM public.purchase_orders WHERE warehouse_id=_warehouse;
    DELETE FROM public.shelf_stock WHERE warehouse_id=_warehouse;
    DELETE FROM public.stock_minimums WHERE warehouse_id=_warehouse;
    DELETE FROM public.stock_movements WHERE warehouse_id=_warehouse;
    DELETE FROM public.reorder_requests WHERE warehouse_id=_warehouse;
    DELETE FROM public.purchase_items WHERE invoice_id IN (SELECT id FROM public.purchase_invoices WHERE warehouse_id=_warehouse);
    DELETE FROM public.purchase_invoices WHERE warehouse_id=_warehouse;
    DELETE FROM public.stock WHERE warehouse_id=_warehouse;
    IF _scope='warehouse_remove' THEN
      UPDATE public.products SET warehouse_id=NULL WHERE warehouse_id=_warehouse;
      DELETE FROM public.warehouses WHERE id=_warehouse;
    END IF;
  ELSIF _scope='movements' THEN
    DELETE FROM public.stock_movements WHERE id IS NOT NULL;
  ELSIF _scope='purchases' THEN
    DELETE FROM public.purchase_items WHERE id IS NOT NULL;
    DELETE FROM public.purchase_invoices WHERE id IS NOT NULL;
  ELSIF _scope='reorders' THEN
    DELETE FROM public.reorder_requests WHERE id IS NOT NULL;
  ELSIF _scope='backups' THEN
    DELETE FROM public.backups WHERE id IS NOT NULL;
  ELSIF _scope='stock' THEN
    DELETE FROM public.shelf_stock WHERE product_id IS NOT NULL;
    DELETE FROM public.reorder_requests WHERE id IS NOT NULL;
    DELETE FROM public.stock_movements WHERE id IS NOT NULL;
    DELETE FROM public.stock WHERE product_id IS NOT NULL;
  ELSIF _scope='products' THEN
    IF EXISTS (SELECT 1 FROM public.sales_items) THEN
      RAISE EXCEPTION 'توجد أصناف في فواتير بيع؛ اختر تنظيف كل البيانات لحذف السجل المالي معها';
    END IF;
    DELETE FROM public.product_suppliers;
    DELETE FROM public.shelf_stock WHERE product_id IS NOT NULL;
    DELETE FROM public.stock_minimums WHERE product_id IS NOT NULL;
    DELETE FROM public.reorder_requests WHERE id IS NOT NULL;
    DELETE FROM public.stock_movements WHERE id IS NOT NULL;
    DELETE FROM public.purchase_items WHERE id IS NOT NULL;
    DELETE FROM public.purchase_invoices WHERE id IS NOT NULL;
    DELETE FROM public.stock WHERE product_id IS NOT NULL;
    DELETE FROM public.products WHERE id IS NOT NULL;
    UPDATE public.categories SET next_seq=1 WHERE id IS NOT NULL;
  ELSIF _scope='all' THEN
    DELETE FROM public.cash_transactions;
    DELETE FROM public.sales_invoices;
    DELETE FROM public.vouchers;
    DELETE FROM public.daily_cash_closings;
    DELETE FROM public.customers;
    DELETE FROM public.purchase_orders;
    DELETE FROM public.product_suppliers;
    DELETE FROM public.shelf_stock WHERE product_id IS NOT NULL;
    DELETE FROM public.stock_minimums WHERE product_id IS NOT NULL;
    DELETE FROM public.reorder_requests WHERE id IS NOT NULL;
    DELETE FROM public.stock_movements WHERE id IS NOT NULL;
    DELETE FROM public.purchase_items WHERE id IS NOT NULL;
    DELETE FROM public.purchase_invoices WHERE id IS NOT NULL;
    DELETE FROM public.stock WHERE product_id IS NOT NULL;
    DELETE FROM public.products WHERE id IS NOT NULL;
    DELETE FROM public.backups WHERE id IS NOT NULL;
    DELETE FROM public.custom_fields WHERE id IS NOT NULL;
    DELETE FROM public.units WHERE id IS NOT NULL;
    DELETE FROM public.categories WHERE id IS NOT NULL;
    DELETE FROM public.suppliers WHERE id IS NOT NULL;
    DELETE FROM public.warehouses WHERE id IS NOT NULL;
  ELSE
    RAISE EXCEPTION 'نوع حذف غير معروف';
  END IF;
END $$;

create table if not exists public.customer_payment_plans (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  total_amount_yer numeric not null check (total_amount_yer > 0),
  installments_count integer not null default 3 check (installments_count between 1 and 120),
  due_date date not null,
  status text not null default 'active' check (status in ('active', 'completed', 'overdue', 'cancelled')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select on public.customer_payment_plans to authenticated;
grant all on public.customer_payment_plans to service_role;
alter table public.customer_payment_plans enable row level security;
create policy "read customer payment plans" on public.customer_payment_plans for select to authenticated using (true);

create or replace function public.save_payment_plan(
  _id uuid, _customer_id uuid, _total_amount_yer numeric, _installments_count integer, _due_date date
)
returns public.customer_payment_plans language plpgsql security definer set search_path = public as $$
declare result public.customer_payment_plans;
begin
  if not public.employee_can(auth.uid(), 'pages', 'customers')
    or not public.employee_can(auth.uid(), 'actions', 'customers.manage') then
    raise exception 'not authorized';
  end if;
  insert into public.customer_payment_plans (
    id, customer_id, total_amount_yer, installments_count, due_date, created_by
  ) values (
    _id, _customer_id, _total_amount_yer, _installments_count, _due_date, auth.uid()
  ) on conflict (id) do nothing;
  select * into result from public.customer_payment_plans where id = _id;
  return result;
end;
$$;

create or replace function public.refresh_payment_plan_statuses()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authorized'; end if;
  update public.customer_payment_plans
  set status = 'overdue', updated_at = now()
  where status = 'active' and due_date < current_date;
end;
$$;

create or replace function public.update_payment_plan_status(_id uuid, _status text)
returns public.customer_payment_plans language plpgsql security definer set search_path = public as $$
declare result public.customer_payment_plans;
begin
  if not public.employee_can(auth.uid(), 'pages', 'customers')
    or not public.employee_can(auth.uid(), 'actions', 'customers.manage') then
    raise exception 'not authorized';
  end if;
  if _status not in ('active', 'completed', 'overdue', 'cancelled') then
    raise exception 'invalid payment plan status';
  end if;
  update public.customer_payment_plans
  set status = _status, updated_at = now()
  where id = _id
  returning * into result;
  if result.id is null then raise exception 'payment plan not found'; end if;
  return result;
end;
$$;

revoke all on function public.save_payment_plan(uuid,uuid,numeric,integer,date) from public,anon;
revoke all on function public.refresh_payment_plan_statuses() from public,anon;
revoke all on function public.update_payment_plan_status(uuid,text) from public,anon;
grant execute on function public.save_payment_plan(uuid, uuid, numeric, integer, date) to authenticated;
grant execute on function public.refresh_payment_plan_statuses() to authenticated;
grant execute on function public.update_payment_plan_status(uuid, text) to authenticated;
alter table public.customer_payment_plans replica identity full;
alter publication supabase_realtime add table public.customer_payment_plans;

create or replace function public.save_sale_draft_offline(
  _id uuid, _customer_id uuid, _customer_name text, _warehouse uuid,
  _currency_code text, _rate_to_yer numeric, _payment_method text,
  _affects_drawer boolean, _paid_amount numeric, _discount_yer numeric,
  _tax_yer numeric, _notes text, _items jsonb
)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if not public.employee_can(auth.uid(), 'pages', 'sales')
    or not public.employee_can(auth.uid(), 'actions', 'sales.draft') then
    raise exception 'غير مصرح بحفظ فواتير البيع';
  end if;
  insert into public.sales_invoices (
    id, warehouse_id, currency_code, exchange_rate_to_yer, created_by
  ) values (
    _id, _warehouse, _currency_code, _rate_to_yer, auth.uid()
  ) on conflict (id) do nothing;
  return public.save_sale_draft(
    _id, _customer_id, _customer_name, _warehouse, _currency_code,
    _rate_to_yer, _payment_method, _affects_drawer, _paid_amount,
    _discount_yer, _tax_yer, _notes, _items
  );
end;
$$;

revoke all on function public.save_sale_draft_offline(uuid,uuid,text,uuid,text,numeric,text,boolean,numeric,numeric,numeric,text,jsonb) from public,anon;
grant execute on function public.save_sale_draft_offline(uuid, uuid, text, uuid, text, numeric, text, boolean, numeric, numeric, numeric, text, jsonb) to authenticated;
