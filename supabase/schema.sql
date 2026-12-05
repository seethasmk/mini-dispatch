-- Mini Dispatch schema
-- Run in Supabase SQL Editor on a fresh project.

create extension if not exists btree_gist;

-- ========== Trucks ==========
create table trucks (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  model text not null,
  status text not null default 'available'
    check (status in ('available', 'in_maintenance', 'dispatched')),
  terminal text not null,
  next_inspection_due date not null,
  notes text,
  created_at timestamptz not null default now()
);

-- ========== Dispatches ==========
-- Same truck cannot have overlapping time windows (enforced by the DB).
create table dispatches (
  id uuid primary key default gen_random_uuid(),
  truck_id uuid not null references trucks(id),
  load_ref text not null,
  origin text not null,
  destination text not null,
  time_window tstzrange not null,
  created_at timestamptz not null default now(),
  exclude using gist (truck_id with =, time_window with &&)
);

-- Block dispatch if truck is in maintenance or inspection is overdue.
create or replace function check_truck_can_dispatch()
returns trigger as $$
declare
  t trucks%rowtype;
begin
  select * into t from trucks where id = new.truck_id;

  if t.status = 'in_maintenance' then
    raise exception 'Truck % is in maintenance', t.name;
  end if;

  if t.next_inspection_due < lower(new.time_window)::date then
    raise exception 'Truck % inspection overdue', t.name;
  end if;

  return new;
end;
$$ language plpgsql;

create trigger before_dispatch_insert
before insert or update on dispatches
for each row execute function check_truck_can_dispatch();

-- ========== Audit log ==========
create table audit_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  action text not null,
  row_id uuid,
  old_data jsonb,
  new_data jsonb,
  changed_at timestamptz not null default now()
);

-- security definer: trigger can write the log even though clients cannot.
create or replace function log_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into audit_log (table_name, action, row_id, old_data, new_data)
  values (
    tg_table_name,
    tg_op,
    coalesce(new.id, old.id),
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end
  );
  return coalesce(new, old);
end;
$$;

create trigger audit_trucks
after insert or update or delete on trucks
for each row execute function log_change();

create trigger audit_dispatches
after insert or update or delete on dispatches
for each row execute function log_change();

-- ========== Row Level Security ==========
-- Demo without login. In production, restrict to authenticated roles.
alter table trucks enable row level security;
alter table dispatches enable row level security;
alter table audit_log enable row level security;

create policy "read trucks" on trucks for select to anon using (true);
create policy "update trucks" on trucks for update to anon using (true);
create policy "read dispatches" on dispatches for select to anon using (true);
create policy "create dispatches" on dispatches for insert to anon with check (true);
create policy "read audit" on audit_log for select to anon using (true);

-- ========== Realtime ==========
alter publication supabase_realtime add table trucks, dispatches;

-- ========== Seed data ==========
insert into trucks (name, model, terminal, next_inspection_due, notes) values
  ('T1', 'Peterbilt 579', 'Dallas',  current_date + 30, null),
  ('T2', 'Volvo VNL',     'Dallas',  current_date + 10, 'tire pressure low'),
  ('T3', 'Peterbilt 579', 'Houston', current_date + 45, null),
  ('T4', 'Volvo VNL',     'Houston', current_date - 2,  'inspection overdue');