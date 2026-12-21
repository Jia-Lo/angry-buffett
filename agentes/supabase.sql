-- Tabla de agentes personales de angrybuffett.com
-- Pégalo entero en Supabase → SQL Editor → New query → Run.
create table if not exists public.agentes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique default auth.uid() references auth.users (id) on delete cascade,
  config jsonb not null,
  creado timestamptz not null default now(),
  actualizado timestamptz not null default now()
);

-- Cada usuario solo ve y cambia SU agente. El robot usa la clave de servicio (secreto de GitHub).
alter table public.agentes enable row level security;
drop policy if exists "ver mi agente" on public.agentes;
drop policy if exists "crear mi agente" on public.agentes;
drop policy if exists "editar mi agente" on public.agentes;
create policy "ver mi agente" on public.agentes for select to authenticated using (auth.uid() = user_id);
create policy "crear mi agente" on public.agentes for insert to authenticated with check (auth.uid() = user_id);
create policy "editar mi agente" on public.agentes for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Permisos de la API (el proyecto no da acceso automático a tablas nuevas)
grant usage on schema public to authenticated, service_role;
grant select, insert, update on public.agentes to authenticated;
grant all on public.agentes to service_role;
