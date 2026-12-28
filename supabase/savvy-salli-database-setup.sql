-- =====================================================================
-- Savvy Salli — database setup
-- Paste this whole file into Supabase: SQL Editor -> New query -> Run.
-- Safe to run once on a brand-new project.
-- =====================================================================

-- ---------- Causes: the nonprofits a sale can support ----------
create table public.causes (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  venmo       text,                 -- e.g. @melroseyouthhockey2025
  website     text,
  created_by  uuid references auth.users(id),
  created_at  timestamptz not null default now()
);

-- ---------- Sales: one yard sale, owned by one seller ----------
create table public.sales (
  id             uuid primary key default gen_random_uuid(),
  slug           text not null unique,          -- savvysalli.com/sale/<slug>
  seller_id      uuid not null references auth.users(id) on delete cascade,
  title          text not null,
  description    text,
  town           text not null,
  zip            text not null check (zip ~ '^[0-9]{5}$'),
  kind           text not null default 'virtual' check (kind in ('virtual','driveway')),
  shop_closes    date not null,                 -- last day to claim
  pickup_date    date not null,
  pickup_window  text not null,                 -- e.g. '10am–1pm'
  pickup_note    text,                          -- address, sent only to buyers after claiming
  cause_id       uuid references public.causes(id),
  give_pct       int  not null default 100 check (give_pct between 20 and 100),
  status         text not null default 'draft' check (status in ('draft','live','paused','closed')),
  created_at     timestamptz not null default now()
);

-- ---------- Items: what's for sale ----------
create table public.items (
  id           uuid primary key default gen_random_uuid(),
  sale_id      uuid not null references public.sales(id) on delete cascade,
  title        text not null,
  brand        text,
  size         text,
  category     text,
  condition    text,
  description  text,
  price        numeric(8,2) not null check (price >= 0),
  photo_path   text,          -- file in the item-photos storage bucket
  tag_path     text,
  status       text not null default 'available' check (status in ('available','claimed','sold','hidden')),
  sort         int not null default 0,
  created_at   timestamptz not null default now()
);
create index on public.items (sale_id);

-- ---------- Claims: a buyer's order ----------
create table public.claims (
  id                uuid primary key default gen_random_uuid(),
  sale_id           uuid not null references public.sales(id) on delete cascade,
  order_code        text not null unique,
  buyer_first_name  text not null,
  buyer_email       text not null,
  total             numeric(8,2) not null,
  paid              boolean not null default false,   -- seller ticks when Venmo arrives
  picked_up         boolean not null default false,
  created_at        timestamptz not null default now()
);

create table public.claim_items (
  claim_id  uuid not null references public.claims(id) on delete cascade,
  item_id   uuid not null unique references public.items(id) on delete cascade,  -- unique = an item can only be claimed once
  primary key (claim_id, item_id)
);

-- =====================================================================
-- Security rules (Row Level Security)
-- Anyone can browse live sales. Only a sale's owner can change it.
-- Buyers never read claims directly; they claim through a safe function.
-- =====================================================================
alter table public.causes      enable row level security;
alter table public.sales       enable row level security;
alter table public.items       enable row level security;
alter table public.claims      enable row level security;
alter table public.claim_items enable row level security;

-- Causes
create policy "causes are public"        on public.causes for select using (true);
create policy "signed-in users add causes" on public.causes for insert to authenticated with check (created_by = auth.uid());

-- Sales
create policy "live sales are public" on public.sales for select
  using (status in ('live','closed') or seller_id = auth.uid());
create policy "sellers create their sales" on public.sales for insert to authenticated
  with check (seller_id = auth.uid());
create policy "sellers edit their sales" on public.sales for update to authenticated
  using (seller_id = auth.uid()) with check (seller_id = auth.uid());
create policy "sellers delete their sales" on public.sales for delete to authenticated
  using (seller_id = auth.uid());

-- Items
create policy "items in live sales are public" on public.items for select
  using (
    (status <> 'hidden' and exists (select 1 from public.sales s where s.id = sale_id and s.status in ('live','closed')))
    or exists (select 1 from public.sales s where s.id = sale_id and s.seller_id = auth.uid())
  );
create policy "sellers manage their items" on public.items for all to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id and s.seller_id = auth.uid()))
  with check (exists (select 1 from public.sales s where s.id = sale_id and s.seller_id = auth.uid()));

-- Claims: only the seller of that sale can see or update them
create policy "sellers see their claims" on public.claims for select to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id and s.seller_id = auth.uid()));
create policy "sellers update their claims" on public.claims for update to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id and s.seller_id = auth.uid()));
create policy "sellers see their claim items" on public.claim_items for select to authenticated
  using (exists (select 1 from public.claims c join public.sales s on s.id = c.sale_id
                 where c.id = claim_id and s.seller_id = auth.uid()));

-- =====================================================================
-- The claim function: claims items safely so nothing is claimed twice.
-- Buyers (not signed in) call this from the sale page.
-- =====================================================================
create or replace function public.claim_items(
  p_sale  uuid,
  p_items uuid[],
  p_name  text,
  p_email text
) returns table (out_order_code text, out_total numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids   uuid[] := array(select distinct unnest(p_items));
  v_count int;
  v_total numeric;
  v_code  text;
  v_claim uuid;
begin
  if coalesce(trim(p_name), '') = '' or coalesce(trim(p_email), '') = '' then
    raise exception 'Please enter your first name and email.';
  end if;
  if coalesce(array_length(v_ids, 1), 0) = 0 or array_length(v_ids, 1) > 50 then
    raise exception 'Please choose between 1 and 50 items.';
  end if;

  perform 1 from sales
   where id = p_sale and status = 'live' and current_date <= shop_closes;
  if not found then
    raise exception 'Sorry, this sale is not taking claims right now.';
  end if;

  -- Lock the chosen items so two buyers can't claim the same thing at once
  perform 1 from items where id = any(v_ids) and sale_id = p_sale for update;

  select count(*), coalesce(sum(price), 0) into v_count, v_total
    from items
   where id = any(v_ids) and sale_id = p_sale and status = 'available';

  if v_count <> array_length(v_ids, 1) then
    raise exception 'Sorry, one of your items was just claimed by someone else. Please refresh and try again.';
  end if;

  v_code := 'SS-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));

  insert into claims (sale_id, order_code, buyer_first_name, buyer_email, total)
  values (p_sale, v_code, trim(p_name), lower(trim(p_email)), v_total)
  returning id into v_claim;

  insert into claim_items (claim_id, item_id)
  select v_claim, unnest(v_ids);

  update items set status = 'claimed' where id = any(v_ids);

  return query select v_code, v_total;
end;
$$;

revoke all on function public.claim_items(uuid, uuid[], text, text) from public;
grant execute on function public.claim_items(uuid, uuid[], text, text) to anon, authenticated;

-- =====================================================================
-- Photo storage: public to view, each seller uploads into their own folder
-- =====================================================================
insert into storage.buckets (id, name, public) values ('item-photos', 'item-photos', true)
on conflict (id) do nothing;

create policy "item photos are public" on storage.objects for select
  using (bucket_id = 'item-photos');
create policy "sellers upload to their folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'item-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "sellers change their photos" on storage.objects for update to authenticated
  using (bucket_id = 'item-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "sellers delete their photos" on storage.objects for delete to authenticated
  using (bucket_id = 'item-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------- Table access for the website (security rules above still apply) ----------
grant usage on schema public to anon, authenticated;
grant select on public.causes, public.sales, public.items to anon, authenticated;
grant insert on public.causes to authenticated;
grant insert, update, delete on public.sales, public.items to authenticated;
grant select, update on public.claims to authenticated;
grant select on public.claim_items to authenticated;

-- ---------- Starter data: your first cause ----------
insert into public.causes (name, venmo) values ('Melrose Youth Hockey', '@melroseyouthhockey2025');
