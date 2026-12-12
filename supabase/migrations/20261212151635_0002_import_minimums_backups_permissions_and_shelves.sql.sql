/*
# Import minimums, backups, permissions, and shelves

1. New Tables
- `stock_minimums`: per product/warehouse minimum quantities
- `backups`: admin-managed JSON backups
- `employee_permissions`: per-employee page/action/field permission arrays
- `shelf_stock`: quantities per shelf within a warehouse
2. Modified Tables
- `products`: adds expiry_date and supplier columns
3. New Functions
- `employee_can`: central permission check (admin bypass, per-employee overrides, role defaults)
- `visible_products`: field-level filtered product lookup
- `guard_product_permissions` trigger: enforces field/price permissions on product writes
- `save_product_attributes`, `clamp_shelf_stock`, `transfer_shelf_stock`
4. Security
- RLS + field-scoped policies on inventory reads; product direct SELECT revoked in favor of visible_products
- All operation functions restricted to authenticated with permission checks
*/
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS expiry_date date;
ALTER TABLE public.products ADD COLUMN supplier text;
COMMENT ON COLUMN public.products.supplier IS 'اسم المورد الافتراضي للصنف';

CREATE TABLE public.stock_minimums (
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  warehouse_id uuid NOT NULL REFERENCES public.warehouses(id) ON DELETE CASCADE,
  min_qty numeric NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, warehouse_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.stock_minimums TO authenticated;
GRANT ALL ON public.stock_minimums TO service_role;
ALTER TABLE public.stock_minimums ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read minimums" ON public.stock_minimums FOR SELECT TO authenticated USING (true);
CREATE POLICY "managers write minimums" ON public.stock_minimums FOR ALL TO authenticated
  USING ((select public.can_manage_stock((select auth.uid()))))
  WITH CHECK ((select public.can_manage_stock((select auth.uid()))));
ALTER PUBLICATION supabase_realtime ADD TABLE public.stock_minimums;

CREATE TABLE public.backups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid,
  size_bytes integer NOT NULL DEFAULT 0,
  data jsonb NOT NULL
);
GRANT SELECT, INSERT, DELETE ON public.backups TO authenticated;
GRANT ALL ON public.backups TO service_role;
ALTER TABLE public.backups ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admin manage backups" ON public.backups FOR ALL TO authenticated
  USING ((select public.has_role((select auth.uid()), 'admin')))
  WITH CHECK ((select public.has_role((select auth.uid()), 'admin')));

CREATE TABLE public.employee_permissions (user_id uuid PRIMARY KEY, pages text[] NOT NULL DEFAULT '{}', actions text[] NOT NULL DEFAULT '{}', fields text[] NOT NULL DEFAULT '{}', updated_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT,INSERT,UPDATE,DELETE ON public.employee_permissions TO authenticated;
GRANT ALL ON public.employee_permissions TO service_role;
ALTER TABLE public.employee_permissions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read own permissions or admin" ON public.employee_permissions FOR SELECT TO authenticated USING (user_id=auth.uid() OR public.has_role(auth.uid(),'admin'));
CREATE POLICY "admin configure permissions" ON public.employee_permissions FOR ALL TO authenticated USING (public.has_role(auth.uid(),'admin')) WITH CHECK (public.has_role(auth.uid(),'admin'));
CREATE FUNCTION public.employee_can(_user_id uuid,_kind text,_key text) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE cfg public.employee_permissions; manager boolean;
BEGIN
IF _user_id IS NULL THEN RETURN false; END IF;
IF public.has_role(_user_id,'admin') THEN RETURN true; END IF;
SELECT * INTO cfg FROM public.employee_permissions WHERE user_id=_user_id;
IF FOUND THEN RETURN CASE _kind WHEN 'pages' THEN _key=ANY(cfg.pages) WHEN 'actions' THEN _key=ANY(cfg.actions) WHEN 'fields' THEN _key=ANY(cfg.fields) ELSE false END; END IF;
manager:=public.has_role(_user_id,'storekeeper');
IF _kind='fields' THEN RETURN true; END IF;
IF _kind='pages' THEN RETURN _key=ANY(CASE WHEN manager THEN ARRAY['dashboard','inventory','purchases','prices','alerts','labels','catalog','stocktake','transfers','reorders','settings'] ELSE ARRAY['dashboard','inventory','alerts','labels','catalog'] END); END IF;
IF _kind='actions' THEN RETURN _key=ANY(CASE WHEN manager THEN ARRAY['inventory.create','inventory.edit','inventory.import','inventory.export','prices.update','purchases.post','stocktake.adjust','transfers.post','reorders.receive','settings.manage','catalog.print','labels.print'] ELSE ARRAY['inventory.export','catalog.print','labels.print'] END); END IF;
RETURN false; END $$;
REVOKE ALL ON FUNCTION public.employee_can(uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.employee_can(uuid,text,text) TO authenticated,service_role;
CREATE FUNCTION public.visible_products() RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
IF auth.uid() IS NULL THEN RAISE EXCEPTION 'غير مصرح'; END IF;
IF NOT EXISTS(SELECT 1 FROM unnest(ARRAY['inventory','dashboard','prices','purchases','stocktake','transfers','reorders','catalog','labels','alerts','settings']) x WHERE public.employee_can(auth.uid(),'pages',x)) THEN RETURN; END IF;
RETURN QUERY SELECT (SELECT jsonb_object_agg(e.key,CASE WHEN e.key IN ('id','created_at','updated_at') OR public.employee_can(auth.uid(),'fields',e.key) THEN CASE WHEN e.key='attributes' AND EXISTS(SELECT 1 FROM public.employee_permissions WHERE user_id=auth.uid()) AND NOT public.has_role(auth.uid(),'admin') THEN COALESCE((SELECT jsonb_object_agg(a.key,a.value) FROM jsonb_each(e.value) a WHERE public.employee_can(auth.uid(),'fields','attribute:'||a.key)),'{}'::jsonb) ELSE e.value END ELSE 'null'::jsonb END) FROM jsonb_each(to_jsonb(p)) e) FROM public.products p ORDER BY p.name;
END $$;
REVOKE ALL ON FUNCTION public.visible_products() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.visible_products() TO authenticated;
REVOKE SELECT ON public.products FROM authenticated;
GRANT SELECT(id) ON public.products TO authenticated;

CREATE FUNCTION public.guard_product_permissions() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE e record; a record; old_row jsonb;
BEGIN
IF auth.uid() IS NULL THEN IF current_setting('request.jwt.claim.role',true)='service_role' OR current_setting('role',true)='service_role' THEN RETURN NEW; END IF; RAISE EXCEPTION 'غير مصرح'; END IF;
IF public.has_role(auth.uid(),'admin') THEN RETURN NEW; END IF;
old_row:=CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
FOR e IN SELECT * FROM jsonb_each(to_jsonb(NEW)) LOOP
IF e.key IN ('id','code','custom_barcode','created_at','updated_at') THEN CONTINUE; END IF;
IF TG_OP='UPDATE' AND e.value IS NOT DISTINCT FROM old_row->e.key THEN CONTINUE; END IF;
IF TG_OP='INSERT' AND (e.value='null'::jsonb OR e.value='0'::jsonb OR e.value='{}'::jsonb OR (e.key='unit' AND e.value='"حبة"'::jsonb) OR (e.key='pack_capacity' AND e.value='1'::jsonb)) THEN CONTINUE; END IF;
IF NOT public.employee_can(auth.uid(),'fields',e.key) THEN RAISE EXCEPTION 'لا تملك صلاحية الحقل %',e.key; END IF;
IF e.key=ANY(ARRAY['cost','price','price_special','price_half','price_wholesale','price_bulk']) AND NOT public.employee_can(auth.uid(),'actions','prices.update') THEN RAISE EXCEPTION 'لا تملك صلاحية تغيير الأسعار'; END IF;
IF e.key='attributes' THEN
FOR a IN SELECT * FROM jsonb_each(e.value) LOOP
IF a.value IS DISTINCT FROM old_row->'attributes'->a.key AND NOT public.employee_can(auth.uid(),'fields','attribute:'||a.key) THEN RAISE EXCEPTION 'لا تملك صلاحية الحقل الإضافي'; END IF;
END LOOP;
FOR a IN SELECT * FROM jsonb_each(COALESCE(old_row->'attributes','{}'::jsonb)) LOOP
IF NOT e.value ? a.key AND NOT public.employee_can(auth.uid(),'fields','attribute:'||a.key) THEN RAISE EXCEPTION 'لا تملك صلاحية الحقل الإضافي'; END IF;
END LOOP;
END IF;
END LOOP;
RETURN NEW; END $$;
CREATE TRIGGER enforce_product_permissions BEFORE INSERT OR UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION public.guard_product_permissions();
ALTER POLICY "stock managers write products" ON public.products WITH CHECK(public.employee_can(auth.uid(),'pages','inventory') AND public.employee_can(auth.uid(),'actions','inventory.create'));
ALTER POLICY "stock managers update products" ON public.products USING((public.employee_can(auth.uid(),'pages','inventory') AND public.employee_can(auth.uid(),'actions','inventory.edit')) OR (public.employee_can(auth.uid(),'pages','prices') AND public.employee_can(auth.uid(),'actions','prices.update')));
ALTER POLICY "admin delete products" ON public.products USING(public.employee_can(auth.uid(),'pages','inventory') AND public.employee_can(auth.uid(),'actions','inventory.delete'));
ALTER POLICY "read stock" ON public.stock USING(public.employee_can(auth.uid(),'fields','quantity'));
ALTER POLICY "read movements" ON public.stock_movements USING(public.employee_can(auth.uid(),'fields','quantity'));
ALTER POLICY "read reorders" ON public.reorder_requests USING(public.employee_can(auth.uid(),'fields','quantity') AND (public.employee_can(auth.uid(),'pages','reorders') OR public.employee_can(auth.uid(),'pages','dashboard') OR public.employee_can(auth.uid(),'pages','alerts')));
ALTER POLICY "read minimums" ON public.stock_minimums USING(public.employee_can(auth.uid(),'fields','reorder_level') AND public.employee_can(auth.uid(),'fields','quantity'));
ALTER POLICY "read purchases" ON public.purchase_invoices USING(public.employee_can(auth.uid(),'pages','purchases') AND public.employee_can(auth.uid(),'fields','cost') AND public.employee_can(auth.uid(),'fields','quantity') AND public.employee_can(auth.uid(),'fields','supplier'));
ALTER POLICY "read purchase items" ON public.purchase_items USING(public.employee_can(auth.uid(),'pages','purchases') AND public.employee_can(auth.uid(),'fields','cost') AND public.employee_can(auth.uid(),'fields','quantity'));
DO $$
DECLARE r record; def text; page_key text; action_key text;
BEGIN
FOR r IN SELECT p.oid,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('set_stock','transfer_stock','receive_reorder','post_purchase') LOOP
page_key:=CASE r.proname WHEN 'set_stock' THEN 'stocktake' WHEN 'transfer_stock' THEN 'transfers' WHEN 'receive_reorder' THEN 'reorders' ELSE 'purchases' END;
action_key:=CASE r.proname WHEN 'set_stock' THEN 'stocktake.adjust' WHEN 'transfer_stock' THEN 'transfers.post' WHEN 'receive_reorder' THEN 'reorders.receive' ELSE 'purchases.post' END;
def:=pg_get_functiondef(r.oid);
def:=replace(def,'if not public.can_manage_stock(auth.uid()) then raise exception ''غير مصرح''; end if;',format('if not public.employee_can(auth.uid(),''actions'',%L) or not public.employee_can(auth.uid(),''fields'',''quantity'') or not (public.employee_can(auth.uid(),''pages'',%L)%s) then raise exception ''غير مصرح''; end if;',action_key,page_key,CASE WHEN r.proname='set_stock' THEN ' or (public.employee_can(auth.uid(),''pages'',''inventory'') and public.employee_can(auth.uid(),''actions'',''inventory.create''))' ELSE '' END));
IF r.proname='post_purchase' THEN def:=replace(def,'if jsonb_array_length(_items)','if not public.employee_can(auth.uid(),''fields'',''cost'') or not public.employee_can(auth.uid(),''fields'',''supplier'') then raise exception ''لا تملك صلاحية بيانات الشراء''; end if; if jsonb_array_length(_items)'); END IF;
EXECUTE def;
EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon',r.oid::regprocedure);
EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',r.oid::regprocedure);
END LOOP;
FOR r IN SELECT tablename,policyname FROM pg_policies WHERE schemaname='public' AND policyname IN ('managers write categories','managers manage warehouses','managers write units','managers write fields','managers write minimums') LOOP
EXECUTE format('ALTER POLICY %I ON public.%I USING(public.employee_can(auth.uid(),''pages'',''settings'') AND public.employee_can(auth.uid(),''actions'',''settings.manage'')) WITH CHECK(public.employee_can(auth.uid(),''pages'',''settings'') AND public.employee_can(auth.uid(),''actions'',''settings.manage''))',r.policyname,r.tablename);
END LOOP;
END $$;

CREATE FUNCTION public.save_product_attributes(_product uuid,_attributes jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a record;
BEGIN
IF NOT public.employee_can(auth.uid(),'pages','inventory') OR NOT public.employee_can(auth.uid(),'actions','inventory.edit') THEN RAISE EXCEPTION 'غير مصرح'; END IF;
FOR a IN SELECT * FROM jsonb_each(_attributes) LOOP IF NOT public.employee_can(auth.uid(),'fields','attribute:'||a.key) THEN RAISE EXCEPTION 'غير مصرح'; END IF; END LOOP;
UPDATE public.products SET attributes=attributes||_attributes WHERE id=_product;
END $$;
REVOKE ALL ON FUNCTION public.save_product_attributes(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_product_attributes(uuid,jsonb) TO authenticated;
DO $$ DECLARE def text; BEGIN
SELECT pg_get_functiondef('public.guard_product_permissions()'::regprocedure) INTO def;
def:=replace(def,'IF NOT public.employee_can(auth.uid(),''fields'',e.key) THEN','IF TG_OP=''UPDATE'' AND e.key <> ALL(ARRAY[''cost'',''price'',''price_special'',''price_half'',''price_wholesale'',''price_bulk'']) AND NOT public.employee_can(auth.uid(),''actions'',''inventory.edit'') THEN RAISE EXCEPTION ''لا تملك صلاحية تعديل الصنف''; END IF; IF e.key<>''attributes'' AND NOT public.employee_can(auth.uid(),''fields'',e.key) THEN');
def:=replace(def,'AND NOT public.employee_can(auth.uid(),''actions'',''prices.update'') THEN','AND NOT (public.employee_can(auth.uid(),''actions'',''prices.update'') OR (e.key=''cost'' AND public.employee_can(auth.uid(),''pages'',''purchases'') AND public.employee_can(auth.uid(),''actions'',''purchases.post''))) THEN');
EXECUTE def;
END $$;

CREATE TABLE public.shelf_stock (
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  warehouse_id uuid NOT NULL REFERENCES public.warehouses(id) ON DELETE CASCADE,
  shelf text NOT NULL,
  quantity numeric NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, warehouse_id, shelf)
);
GRANT SELECT ON public.shelf_stock TO authenticated;
GRANT ALL ON public.shelf_stock TO service_role;
ALTER TABLE public.shelf_stock ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read shelf stock" ON public.shelf_stock FOR SELECT TO authenticated USING (public.employee_can(auth.uid(),'fields','quantity'));
ALTER PUBLICATION supabase_realtime ADD TABLE public.shelf_stock;

CREATE FUNCTION public.clamp_shelf_stock() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE excess numeric; r record;
BEGIN
  SELECT coalesce(sum(quantity),0) - NEW.quantity INTO excess FROM public.shelf_stock WHERE product_id=NEW.product_id AND warehouse_id=NEW.warehouse_id;
  IF excess > 0 THEN
    FOR r IN SELECT shelf, quantity FROM public.shelf_stock WHERE product_id=NEW.product_id AND warehouse_id=NEW.warehouse_id ORDER BY quantity LOOP
      EXIT WHEN excess <= 0;
      IF r.quantity <= excess THEN
        DELETE FROM public.shelf_stock WHERE product_id=NEW.product_id AND warehouse_id=NEW.warehouse_id AND shelf=r.shelf;
        excess := excess - r.quantity;
      ELSE
        UPDATE public.shelf_stock SET quantity=quantity-excess, updated_at=now() WHERE product_id=NEW.product_id AND warehouse_id=NEW.warehouse_id AND shelf=r.shelf;
        excess := 0;
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER clamp_shelf_stock AFTER UPDATE OF quantity ON public.stock FOR EACH ROW EXECUTE FUNCTION public.clamp_shelf_stock();

CREATE FUNCTION public.transfer_shelf_stock(_product uuid, _from_wh uuid, _from_shelf text, _to_wh uuid, _to_shelf text, _qty numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE total numeric; assigned numeric; src numeric;
  fs text := coalesce(btrim(_from_shelf),''); ts text := coalesce(btrim(_to_shelf),'');
  note_txt text;
BEGIN
  IF NOT (public.employee_can(auth.uid(),'actions','transfers.post') AND public.employee_can(auth.uid(),'fields','quantity') AND public.employee_can(auth.uid(),'pages','transfers')) THEN
    RAISE EXCEPTION 'غير مصرح';
  END IF;
  IF _qty IS NULL OR _qty <= 0 THEN RAISE EXCEPTION 'الكمية يجب أن تكون أكبر من صفر'; END IF;
  IF _from_wh = _to_wh AND fs = ts THEN RAISE EXCEPTION 'اختر رفاً أو مستودعاً مختلفاً'; END IF;
  SELECT quantity INTO total FROM public.stock WHERE product_id=_product AND warehouse_id=_from_wh FOR UPDATE;
  total := coalesce(total,0);
  IF total < _qty THEN RAISE EXCEPTION 'الكمية المتوفرة غير كافية'; END IF;
  IF fs <> '' THEN
    SELECT quantity INTO src FROM public.shelf_stock WHERE product_id=_product AND warehouse_id=_from_wh AND shelf=fs FOR UPDATE;
    IF coalesce(src,0) < _qty THEN RAISE EXCEPTION 'الكمية على الرف المصدر غير كافية'; END IF;
    IF src = _qty THEN
      DELETE FROM public.shelf_stock WHERE product_id=_product AND warehouse_id=_from_wh AND shelf=fs;
    ELSE
      UPDATE public.shelf_stock SET quantity=quantity-_qty, updated_at=now() WHERE product_id=_product AND warehouse_id=_from_wh AND shelf=fs;
    END IF;
  ELSE
    SELECT coalesce(sum(quantity),0) INTO assigned FROM public.shelf_stock WHERE product_id=_product AND warehouse_id=_from_wh;
    IF total - assigned < _qty THEN RAISE EXCEPTION 'الكمية غير الموزعة على الرفوف غير كافية'; END IF;
  END IF;
  note_txt := format('من رف %s إلى رف %s', CASE WHEN fs='' THEN 'غير محدد' ELSE fs END, CASE WHEN ts='' THEN 'غير محدد' ELSE ts END);
  IF _from_wh <> _to_wh THEN
    UPDATE public.stock SET quantity=quantity-_qty, updated_at=now() WHERE product_id=_product AND warehouse_id=_from_wh;
    INSERT INTO public.stock (product_id, warehouse_id, quantity) VALUES (_product,_to_wh,_qty)
      ON CONFLICT (product_id, warehouse_id) DO UPDATE SET quantity=public.stock.quantity+excluded.quantity, updated_at=now();
    INSERT INTO public.stock_movements (product_id, warehouse_id, kind, quantity, user_id, note) VALUES
      (_product,_from_wh,'transfer_out',-_qty,auth.uid(),note_txt), (_product,_to_wh,'transfer_in',_qty,auth.uid(),note_txt);
  ELSE
    INSERT INTO public.stock_movements (product_id, warehouse_id, kind, quantity, user_id, note) VALUES
      (_product,_from_wh,'shelf_out',-_qty,auth.uid(),note_txt), (_product,_to_wh,'shelf_in',_qty,auth.uid(),note_txt);
  END IF;
  IF ts <> '' THEN
    INSERT INTO public.shelf_stock (product_id, warehouse_id, shelf, quantity) VALUES (_product,_to_wh,ts,_qty)
      ON CONFLICT (product_id, warehouse_id, shelf) DO UPDATE SET quantity=public.shelf_stock.quantity+excluded.quantity, updated_at=now();
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.transfer_shelf_stock(uuid,uuid,text,uuid,text,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_shelf_stock(uuid,uuid,text,uuid,text,numeric) TO authenticated;
