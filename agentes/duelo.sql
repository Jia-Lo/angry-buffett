-- Duelo «Tu IA contra ti»: las órdenes que cada usuario da a su propia cartera.
-- La web solo puede dejar órdenes pendientes (o cancelarlas); el robot (clave de servicio)
-- las valida y las ejecuta al precio real en su siguiente revisión, como un bróker.
create table if not exists public.duelo_ordenes (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  agente_id uuid not null references public.agentes (id) on delete cascade,
  tipo text not null check (tipo in ('COMPRA', 'VENTA')),
  ticker text not null check (ticker ~ '^[A-Z0-9.^=-]{1,15}$'),
  importe numeric check (importe is null or (importe >= 100 and importe <= 1000000 and mod(importe, 100) = 0)),
  todo boolean not null default false,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'hecha', 'rechazada', 'cancelada')),
  motivo text,
  creado timestamptz not null default now(),
  resuelto timestamptz,
  check ((tipo = 'COMPRA' and importe is not null and not todo) or (tipo = 'VENTA' and (todo or importe is not null)))
);
create index if not exists duelo_ordenes_pendientes on public.duelo_ordenes (estado) where estado = 'pendiente';
create index if not exists duelo_ordenes_agente on public.duelo_ordenes (agente_id, creado desc);

-- Lo que la web no puede falsear: fecha, estado inicial y un límite de órdenes al día.
create or replace function public.duelo_ordenes_nueva() returns trigger language plpgsql as $$
begin
  new.creado := now(); new.estado := 'pendiente'; new.motivo := null; new.resuelto := null;
  if (select count(*) from public.duelo_ordenes o where o.user_id = new.user_id
      and o.creado > date_trunc('day', now() at time zone 'Europe/Madrid') at time zone 'Europe/Madrid') >= 20 then
    raise exception 'Has llegado al máximo de 20 órdenes por hoy';
  end if;
  return new;
end $$;
drop trigger if exists duelo_ordenes_nueva on public.duelo_ordenes;
create trigger duelo_ordenes_nueva before insert on public.duelo_ordenes for each row execute function public.duelo_ordenes_nueva();

alter table public.duelo_ordenes enable row level security;
drop policy if exists "ver mis ordenes" on public.duelo_ordenes;
drop policy if exists "dar mis ordenes" on public.duelo_ordenes;
drop policy if exists "cancelar mis ordenes" on public.duelo_ordenes;
create policy "ver mis ordenes" on public.duelo_ordenes for select to authenticated using (auth.uid() = user_id);
create policy "dar mis ordenes" on public.duelo_ordenes for insert to authenticated
  with check (auth.uid() = user_id and exists (select 1 from public.agentes a where a.id = agente_id and a.user_id = auth.uid()));
create policy "cancelar mis ordenes" on public.duelo_ordenes for update to authenticated
  using (auth.uid() = user_id and estado = 'pendiente') with check (auth.uid() = user_id and estado = 'cancelada');

grant usage on schema public to authenticated, service_role;
grant select, insert on public.duelo_ordenes to authenticated;
grant update (estado) on public.duelo_ordenes to authenticated;
grant all on public.duelo_ordenes to service_role;
