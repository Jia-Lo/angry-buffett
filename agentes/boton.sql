-- Botón «Poner todo en marcha» (Administración, solo la administradora principal).
-- La página deja una petición; el robot (cada minuto si el vigilante está vivo, y cada 10 min
-- con un vigía de respaldo en GitHub) la recoge, despierta lo que esté parado y actualiza.
create table if not exists public.peticiones_actualizar (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  creada timestamptz not null default now(),
  estado text not null default 'pendiente' check (estado in ('pendiente', 'en_marcha', 'hecha', 'fallida')),
  resumen text,
  terminada timestamptz
);
create index if not exists peticiones_actualizar_pend on public.peticiones_actualizar (estado) where estado in ('pendiente', 'en_marcha');

create or replace function public.peticiones_actualizar_nueva() returns trigger language plpgsql as $$
begin
  new.creada := now(); new.estado := 'pendiente'; new.resumen := null; new.terminada := null;
  if exists (select 1 from public.peticiones_actualizar p where p.estado in ('pendiente', 'en_marcha') and p.creada > now() - interval '45 minutes') then
    raise exception 'Ya hay una actualización en marcha';
  end if;
  return new;
end $$;
drop trigger if exists peticiones_actualizar_nueva on public.peticiones_actualizar;
create trigger peticiones_actualizar_nueva before insert on public.peticiones_actualizar for each row execute function public.peticiones_actualizar_nueva();

alter table public.peticiones_actualizar enable row level security;
drop policy if exists "admin total ve peticiones" on public.peticiones_actualizar;
drop policy if exists "admin total pide" on public.peticiones_actualizar;
create policy "admin total ve peticiones" on public.peticiones_actualizar for select to authenticated using (public.es_admin_total());
create policy "admin total pide" on public.peticiones_actualizar for insert to authenticated with check (public.es_admin_total() and auth.uid() = user_id);
grant select, insert on public.peticiones_actualizar to authenticated;
grant all on public.peticiones_actualizar to service_role;
