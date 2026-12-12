/*
# Import profiles, roles, and inventory tables
1. New Types
- `app_role` enum: admin, storekeeper, cashier
2. New Tables
- `profiles`: user profile keyed to auth.users with username and full name
- `user_roles`: role assignments per user
- `warehouses`: storage locations, seeded with two defaults
- `products`: catalog items with barcode, unit, price, reorder levels
- `stock`: quantity per product per warehouse
- `stock_movements`: audit trail of stock changes
- `reorder_requests`: pending reorder tracking
3. Security
- RLS enabled on all tables; staff can read, stock managers write products, admins manage warehouses
- Helper functions has_role / can_manage_stock restricted to authenticated + service_role
- Trigger handle_new_user creates a profile and default role for every new auth user
*/

create type public.app_role as enum ('admin','storekeeper','cashier');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  full_name text,
  created_at timestamptz not null default now()
);
grant select, update on public.profiles to authenticated;
grant all on public.profiles to service_role;
alter table public.profiles enable row level security;

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  role public.app_role not null,
  unique (user_id, role)
);
grant select, insert, delete on public.user_roles to authenticated;
grant all on public.user_roles to service_role;
alter table public.user_roles enable row level security;

create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role)
$$;

create or replace function public.can_manage_stock(_user_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role in ('admin','storekeeper'))
$$;

create policy "staff read profiles" on public.profiles for select to authenticated using (true);
create policy "own profile update" on public.profiles for update to authenticated using (id = (select auth.uid()));
create policy "read own or admin roles" on public.user_roles for select to authenticated
  using (user_id = (select auth.uid()) or (select public.has_role((select auth.uid()),'admin')));
create policy "admin add roles" on public.user_roles for insert to authenticated
  with check ((select public.has_role((select auth.uid()),'admin')));
create policy "admin remove roles" on public.user_roles for delete to authenticated
  using ((select public.has_role((select auth.uid()),'admin')));

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, username, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'username', split_part(new.email,'@',1)), new.raw_user_meta_data->>'full_name');
  if not exists (select 1 from public.user_roles where role = 'admin') then
    insert into public.user_roles (user_id, role) values (new.id, 'admin');
  else
    insert into public.user_roles (user_id, role) values (new.id, 'cashier');
  end if;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

revoke execute on function public.has_role(uuid, public.app_role) from public, anon;
revoke execute on function public.can_manage_stock(uuid) from public, anon;
grant execute on function public.has_role(uuid, public.app_role) to authenticated, service_role;
grant execute on function public.can_manage_stock(uuid) to authenticated, service_role;

create table public.warehouses (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now()
);
grant select, insert, update, delete on public.warehouses to authenticated;
grant all on public.warehouses to service_role;
alter table public.warehouses enable row level security;
create policy "read warehouses" on public.warehouses for select to authenticated using (true);
create policy "admin manage warehouses" on public.warehouses for all to authenticated
  using ((select public.has_role((select auth.uid()),'admin')))
  with check ((select public.has_role((select auth.uid()),'admin')));

create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  barcode text unique,
  unit text not null default 'حبة',
  price numeric(12,2) not null default 0,
  reorder_level numeric not null default 0,
  reorder_qty numeric not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select, insert, update, delete on public.products to authenticated;
grant all on public.products to service_role;
alter table public.products enable row level security;
create policy "read products" on public.products for select to authenticated using (true);
create policy "stock managers write products" on public.products for insert to authenticated
  with check ((select public.can_manage_stock((select auth.uid()))));
create policy "stock managers update products" on public.products for update to authenticated
  using ((select public.can_manage_stock((select auth.uid()))));
create policy "admin delete products" on public.products for delete to authenticated
  using ((select public.has_role((select auth.uid()),'admin')));

create table public.stock (
  product_id uuid not null references public.products(id) on delete cascade,
  warehouse_id uuid not null references public.warehouses(id) on delete cascade,
  quantity numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (product_id, warehouse_id)
);
grant select on public.stock to authenticated;
grant all on public.stock to service_role;
alter table public.stock enable row level security;
create policy "read stock" on public.stock for select to authenticated using (true);

create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  warehouse_id uuid not null references public.warehouses(id) on delete cascade,
  kind text not null,
  quantity numeric not null,
  note text,
  user_id uuid,
  created_at timestamptz not null default now()
);
grant select on public.stock_movements to authenticated;
grant all on public.stock_movements to service_role;
alter table public.stock_movements enable row level security;
create policy "read movements" on public.stock_movements for select to authenticated using (true);

create table public.reorder_requests (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  warehouse_id uuid not null references public.warehouses(id) on delete cascade,
  quantity numeric not null,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  received_at timestamptz
);
grant select on public.reorder_requests to authenticated;
grant all on public.reorder_requests to service_role;
alter table public.reorder_requests enable row level security;
create policy "read reorders" on public.reorder_requests for select to authenticated using (true);

alter publication supabase_realtime add table public.products, public.stock, public.reorder_requests, public.stock_movements;
insert into public.warehouses (name) values ('المستودع الرئيسي'), ('فرع المبيعات');
