-- Cuentas de Mercado Libre conectadas por negocio (OAuth).
-- meli_user_id es el id del vendedor; las notificaciones de Mercado Libre lo traen en "user_id".
-- El refresh_token es de un solo uso: cada renovacion devuelve uno nuevo que hay que guardar.
create table if not exists meli_cuentas (
  id bigint generated always as identity primary key,
  business_id uuid not null unique,
  meli_user_id bigint not null unique,
  access_token text not null,
  refresh_token text not null,
  expires_at timestamptz not null,
  activo boolean not null default true,
  ultima_orden_at timestamptz,
  created_at timestamptz not null default now()
);

alter table meli_cuentas enable row level security;
