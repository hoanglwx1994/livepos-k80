-- Chạy đoạn SQL này 1 lần trong Supabase Dashboard -> SQL Editor -> New query -> Run
-- Tạo 3 bảng lưu trữ toàn bộ khách hàng, phiên live/đơn chốt và hóa đơn doanh thu

create table if not exists public.livepos_customers (
  customer_key text primary key,
  customer_id text not null,
  fb_user_id text,
  psid text,
  name text not null,
  avatar text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.livepos_sessions (
  id text primary key,
  title text not null,
  page_id text,
  page_name text,
  source_type text default 'live',
  is_simulation boolean default false,
  started_at timestamptz,
  total_customers integer default 0,
  total_items integer default 0,
  total_goods_amount bigint default 0,
  total_shipping bigint default 0,
  total_deposit bigint default 0,
  total_net_amount bigint default 0,
  updated_at timestamptz default now()
);

create table if not exists public.livepos_invoices (
  id text primary key, -- session_id__customer_key
  session_id text not null references public.livepos_sessions(id) on delete cascade,
  customer_key text not null,
  customer_id text not null,
  customer_name text not null,
  items jsonb not null default '[]'::jsonb,
  goods_total bigint default 0,
  shipping_fee bigint default 0,
  deposit bigint default 0,
  final_total bigint default 0,
  status text default 'draft', -- draft | sent | paid
  note text,
  sent_at timestamptz,
  updated_at timestamptz default now()
);

create index if not exists idx_livepos_invoices_session on public.livepos_invoices(session_id);
create index if not exists idx_livepos_invoices_customer on public.livepos_invoices(customer_id);
