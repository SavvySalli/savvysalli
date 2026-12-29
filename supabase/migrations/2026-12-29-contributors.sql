-- Savvy Salli: contributors ("Contribute items to this sale")
-- One private link per sale. A contributor opens it, gives a first name (and an email,
-- required for nonprofit-hosted sales), and adds items that wait for the seller's OK.
-- Contributors sign in as guests (Supabase anonymous sign-in): they can only see and
-- change their own waiting items, and can never act as a seller.

-- ---------- guests can't act as sellers ----------
create or replace function public.is_guest() returns boolean
language sql stable as $$ select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) $$;

drop policy if exists "no guest sellers" on public.sales;
create policy "no guest sellers" on public.sales as restrictive for insert to authenticated with check (not public.is_guest());
drop policy if exists "no guest sale edits" on public.sales;
create policy "no guest sale edits" on public.sales as restrictive for update to authenticated using (not public.is_guest());
drop policy if exists "no guest sale deletes" on public.sales;
create policy "no guest sale deletes" on public.sales as restrictive for delete to authenticated using (not public.is_guest());
drop policy if exists "no guest causes" on public.causes;
create policy "no guest causes" on public.causes as restrictive for insert to authenticated with check (not public.is_guest());

-- ---------- the invite link (kept apart from sales, which the public can read) ----------
create table if not exists public.sale_invites (
  sale_id uuid primary key references public.sales(id) on delete cascade,
  token uuid not null unique default gen_random_uuid(),
  open boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.sale_invites enable row level security;
revoke all on public.sale_invites from anon, authenticated;
grant select, insert, update on public.sale_invites to authenticated;
drop policy if exists "sellers see their invite" on public.sale_invites;
create policy "sellers see their invite" on public.sale_invites for select to authenticated
  using (exists (select 1 from sales s where s.id = sale_id and s.seller_id = auth.uid()));
drop policy if exists "sellers make their invite" on public.sale_invites;
create policy "sellers make their invite" on public.sale_invites for insert to authenticated
  with check (not public.is_guest() and exists (select 1 from sales s where s.id = sale_id and s.seller_id = auth.uid()));
drop policy if exists "sellers change their invite" on public.sale_invites;
create policy "sellers change their invite" on public.sale_invites for update to authenticated
  using (exists (select 1 from sales s where s.id = sale_id and s.seller_id = auth.uid()))
  with check (exists (select 1 from sales s where s.id = sale_id and s.seller_id = auth.uid()));

-- ---------- contributors ----------
create table if not exists public.contributors (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  first_name text not null check (length(trim(first_name)) between 1 and 40),
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  return_key uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  unique (sale_id, user_id)
);
alter table public.contributors enable row level security;
revoke all on public.contributors from anon, authenticated;
grant select (id, sale_id, user_id, first_name, email, created_at) on public.contributors to authenticated;  -- never the return key
drop policy if exists "see myself or my sale's contributors" on public.contributors;
create policy "see myself or my sale's contributors" on public.contributors for select to authenticated
  using (user_id = auth.uid() or exists (select 1 from sales s where s.id = sale_id and s.seller_id = auth.uid()));

-- ---------- items: a "pending" status and who added it ----------
alter table public.items drop constraint if exists items_status_check;
alter table public.items add constraint items_status_check check (status in ('available','claimed','sold','hidden','pending'));
alter table public.items add column if not exists contributor_id uuid references public.contributors(id) on delete set null;

-- the public never sees pending items
drop policy if exists "items in live sales are public" on public.items;
create policy "items in live sales are public" on public.items for select
  using ((status not in ('hidden','pending') and exists (select 1 from sales s where s.id = items.sale_id and s.status in ('live','paused','closed')))
         or exists (select 1 from sales s where s.id = items.sale_id and s.seller_id = auth.uid()));

-- contributors: only their own items, and only while they're waiting for the seller's OK
drop policy if exists "contributors see their items" on public.items;
create policy "contributors see their items" on public.items for select to authenticated
  using (contributor_id in (select c.id from contributors c where c.user_id = auth.uid()));
-- (checked by a trusted helper: guests can't read the invite table themselves)
create or replace function public.can_contribute(p_contributor uuid, p_sale uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from contributors c join sale_invites v on v.sale_id = c.sale_id join sales s on s.id = c.sale_id
                  where c.id = p_contributor and c.user_id = auth.uid() and c.sale_id = p_sale and v.open and s.status <> 'closed');
$$;
revoke all on function public.can_contribute(uuid, uuid) from public;
grant execute on function public.can_contribute(uuid, uuid) to authenticated;
drop policy if exists "contributors add items" on public.items;
create policy "contributors add items" on public.items for insert to authenticated
  with check (status = 'pending' and public.can_contribute(contributor_id, sale_id));
drop policy if exists "contributors change waiting items" on public.items;
create policy "contributors change waiting items" on public.items for update to authenticated
  using (status = 'pending' and contributor_id in (select c.id from contributors c where c.user_id = auth.uid()))
  with check (status = 'pending' and contributor_id in (select c.id from contributors c where c.user_id = auth.uid() and c.sale_id = items.sale_id));
drop policy if exists "contributors remove waiting items" on public.items;
create policy "contributors remove waiting items" on public.items for delete to authenticated
  using (status = 'pending' and contributor_id in (select c.id from contributors c where c.user_id = auth.uid()));

-- ---------- functions the contribute page uses ----------
-- What the landing page shows for a link (anyone with the link)
create or replace function public.contrib_landing(p_token uuid)
returns table (sale_id uuid, title text, town text, pickup_date date, cause_name text, open boolean, email_required boolean, is_my_sale boolean)
language sql stable security definer set search_path = public as $$
  select s.id, s.title, s.town, s.pickup_date, c.name,
         (v.open and s.status <> 'closed'), (s.plan = 'host'), (s.seller_id = auth.uid())
  from sale_invites v join sales s on s.id = v.sale_id left join causes c on c.id = s.cause_id
  where v.token = p_token;
$$;

-- Join (or update your name/email) for the signed-in guest
create or replace function public.join_sale(p_token uuid, p_name text, p_email text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v record; v_id uuid; v_email text := nullif(lower(trim(p_email)), ''); v_name text := trim(p_name);
begin
  if auth.uid() is null then raise exception 'Please refresh the page and try again.'; end if;
  select s.id, s.seller_id, s.plan, s.status, i.open into v from sale_invites i join sales s on s.id = i.sale_id where i.token = p_token;
  if not found then raise exception 'This link isn’t working. Ask the seller for a new one.'; end if;
  if v.seller_id = auth.uid() then raise exception 'This is your own sale. Add items from your dashboard.'; end if;
  if not v.open or v.status = 'closed' then raise exception 'This sale isn’t collecting items right now.'; end if;
  if coalesce(v_name, '') = '' or length(v_name) > 40 then raise exception 'Please enter your first name.'; end if;
  if v.plan = 'host' and v_email is null then raise exception 'Please add your email, so the organizer can reach you.'; end if;
  if v_email is not null and v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Please enter a valid email address.'; end if;
  insert into contributors (sale_id, user_id, first_name, email) values (v.id, auth.uid(), v_name, v_email)
  on conflict (sale_id, user_id) do update set first_name = excluded.first_name, email = coalesce(excluded.email, contributors.email)
  returning id into v_id;
  return v_id;
end $$;

-- Who am I in this sale? (null if I haven't joined)
create or replace function public.my_contributor(p_token uuid)
returns table (id uuid, first_name text, email text)
language sql stable security definer set search_path = public as $$
  select c.id, c.first_name, c.email from contributors c join sale_invites v on v.sale_id = c.sale_id
  where v.token = p_token and c.user_id = auth.uid();
$$;

-- Come back on another device with the link from the welcome email
create or replace function public.reclaim_contributor(p_id uuid, p_key uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_sale uuid; v_other uuid;
begin
  if auth.uid() is null then return false; end if;
  select sale_id into v_sale from contributors where id = p_id and return_key = p_key;
  if not found then return false; end if;
  select id into v_other from contributors where sale_id = v_sale and user_id = auth.uid() and id <> p_id;
  if v_other is not null then
    update items set contributor_id = p_id where contributor_id = v_other;
    delete from contributors where id = v_other;
  end if;
  update contributors set user_id = auth.uid() where id = p_id;
  return true;
end $$;

revoke all on function public.contrib_landing(uuid) from public;
revoke all on function public.join_sale(uuid, text, text) from public;
revoke all on function public.my_contributor(uuid) from public;
revoke all on function public.reclaim_contributor(uuid, uuid) from public;
grant execute on function public.contrib_landing(uuid) to anon, authenticated;
grant execute on function public.join_sale(uuid, text, text) to authenticated;
grant execute on function public.my_contributor(uuid) to authenticated;
grant execute on function public.reclaim_contributor(uuid, uuid) to authenticated;

-- ---------- emails when someone joins ----------
create or replace function public.ss_contributor_notify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.ss_notify('contributor', new.id);
  return new;
end $$;
drop trigger if exists contributors_notify on public.contributors;
create trigger contributors_notify after insert on public.contributors
  for each row execute function public.ss_contributor_notify();
