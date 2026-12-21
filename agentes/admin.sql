-- Panel de administración de angrybuffett.com (se ejecuta una vez en Supabase → SQL Editor).
-- 1) Lista de administradores: solo se cambia desde Supabase, nunca desde la web.
create table if not exists public.admins (user_id uuid primary key references auth.users (id) on delete cascade);
alter table public.admins enable row level security;

create or replace function public.es_admin() returns boolean
language sql security definer set search_path = public stable as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;
revoke all on function public.es_admin() from public, anon;
grant execute on function public.es_admin() to authenticated;

-- 2) Control de agentes: pausa (solo admin) y contador de cambios de parámetros
alter table public.agentes add column if not exists pausado boolean not null default false;
alter table public.agentes add column if not exists cambios int not null default 0;

create or replace function public.agentes_al_crear() returns trigger language plpgsql as $$
begin
  new.pausado := false; new.cambios := 0; new.creado := now(); new.actualizado := now();
  return new;
end $$;
drop trigger if exists agentes_al_crear on public.agentes;
create trigger agentes_al_crear before insert on public.agentes for each row execute function public.agentes_al_crear();

create or replace function public.agentes_al_editar() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.config is distinct from old.config then
    new.cambios := old.cambios + 1; new.actualizado := now();
  else
    new.cambios := old.cambios;
  end if;
  new.user_id := old.user_id; new.creado := old.creado;
  if auth.role() = 'authenticated' and not public.es_admin() then
    new.pausado := old.pausado;           -- un usuario no puede quitarse la pausa
  end if;
  return new;
end $$;
drop trigger if exists agentes_al_editar on public.agentes;
create trigger agentes_al_editar before update on public.agentes for each row execute function public.agentes_al_editar();

-- 3) La administradora ve y pausa todos los agentes
drop policy if exists "admin ve todo" on public.agentes;
drop policy if exists "admin edita" on public.agentes;
create policy "admin ve todo" on public.agentes for select to authenticated using (public.es_admin());
create policy "admin edita" on public.agentes for update to authenticated using (public.es_admin()) with check (public.es_admin());

-- 4) Usuarios con su actividad (correo, alta, último acceso) + su agente. Solo para admins.
create or replace function public.admin_usuarios()
returns table (user_id uuid, email text, alta timestamptz, ultimo_acceso timestamptz, confirmado timestamptz,
               agente_id uuid, config jsonb, pausado boolean, cambios int, agente_creado timestamptz, agente_editado timestamptz)
language plpgsql security definer set search_path = public, auth stable as $$
begin
  if not public.es_admin() then raise exception 'Solo para administración'; end if;
  return query
    select u.id, u.email::text, u.created_at, u.last_sign_in_at, u.email_confirmed_at,
           a.id, a.config, a.pausado, a.cambios, a.creado, a.actualizado
    from auth.users u left join public.agentes a on a.user_id = u.id
    order by u.created_at desc;
end $$;
revoke all on function public.admin_usuarios() from public, anon;
grant execute on function public.admin_usuarios() to authenticated;

-- 5) Para añadir otra persona administradora:
-- insert into public.admins (user_id) select id from auth.users where email = 'correo@ejemplo.com';

select (select count(*) from public.admins) as admins, (select count(*) from auth.users) as usuarios, (select count(*) from public.agentes) as agentes;
