-- Chạy đoạn SQL này 1 lần trong Supabase Dashboard -> SQL Editor -> New query -> Run
-- Tạo 4 bảng: khách hàng, phiên live/doanh thu, hóa đơn và hàng đợi in Cloud (để điện thoại mở chotdon.vercel.app bấm in ra máy K80 ở nhà!)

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
  id text primary key,
  session_id text not null references public.livepos_sessions(id) on delete cascade,
  customer_key text not null,
  customer_id text not null,
  customer_name text not null,
  items jsonb not null default '[]'::jsonb,
  goods_total bigint default 0,
  shipping_fee bigint default 0,
  deposit bigint default 0,
  final_total bigint default 0,
  status text default 'draft',
  note text,
  sent_at timestamptz,
  updated_at timestamptz default now()
);

create table if not exists public.livepos_print_jobs (
  id text primary key,
  session_id text,
  customer_id text,
  customer_name text,
  comment_text text,
  escpos_base64 text not null,
  status text default 'pending', -- pending | printed | error
  error text,
  created_at timestamptz default now(),
  printed_at timestamptz
);

create index if not exists idx_livepos_invoices_session on public.livepos_invoices(session_id);
create index if not exists idx_livepos_print_jobs_status on public.livepos_print_jobs(status, created_at);

-- Cấp quyền đầy đủ cho cả anon, authenticated và service_role
grant all on public.livepos_customers to anon, authenticated, service_role;
grant all on public.livepos_sessions to anon, authenticated, service_role;
grant all on public.livepos_invoices to anon, authenticated, service_role;
grant all on public.livepos_print_jobs to anon, authenticated, service_role;
