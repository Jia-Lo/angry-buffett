-- Administradores de SOLO LECTURA (se ejecuta una vez en Supabase → SQL Editor).
-- 'total'  = Jia: lo ve todo y puede pausar agentes y nombrar lectores.
-- 'lector' = lo ve todo, pero no puede cambiar nada.
alter table public.admins add column if not exists rol text not null default 'total';
alter table public.admins drop constraint if exists admins_rol_ok;
alter table public.admins add constraint admins_rol_ok check (rol in ('total', 'lector'));

-- es_admin() = puede VER la administración (total o lector)
create or replace function public.es_admin() returns boolean
language sql security definer set search_path = public stable as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- es_admin_total() = puede CAMBIAR cosas
create or replace function public.es_admin_total() returns boolean
language sql security definer set search_path = public stable as $$
  select exists (select 1 from public.admins where user_id = auth.uid() and rol = 'total');
$$;
revoke all on function public.es_admin_total() from public, anon;
grant execute on function public.es_admin_total() to authenticated;

create or replace function public.mi_rol_admin() returns text
language sql security definer set search_path = public stable as $$
  select rol from public.admins where user_id = auth.uid();
$$;
revoke all on function public.mi_rol_admin() from public, anon;
grant execute on function public.mi_rol_admin() to authenticated;

-- Ver: cualquier admin. Editar (pausar): solo la total.
drop policy if exists "admin ve todo" on public.agentes;
drop policy if exists "admin edita" on public.agentes;
create policy "admin ve todo" on public.agentes for select to authenticated using (public.es_admin());
create policy "admin edita" on public.agentes for update to authenticated using (public.es_admin_total()) with check (public.es_admin_total());

-- Un lector nunca puede quitar ni poner pausas (ni siquiera a su propio agente)
create or replace function public.agentes_al_editar() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.config is distinct from old.config then
    new.cambios := old.cambios + 1; new.actualizado := now();
  else
    new.cambios := old.cambios;
  end if;
  new.user_id := old.user_id; new.creado := old.creado;
  if auth.role() = 'authenticated' and not public.es_admin_total() then
    new.pausado := old.pausado;
  end if;
  return new;
end $$;

-- La lista de usuarios ahora dice también el rol de cada uno
drop function if exists public.admin_usuarios();
create function public.admin_usuarios()
returns table (user_id uuid, email text, alta timestamptz, ultimo_acceso timestamptz, confirmado timestamptz,
               agente_id uuid, config jsonb, pausado boolean, cambios int, agente_creado timestamptz, agente_editado timestamptz,
               rol text)
language plpgsql security definer set search_path = public, auth stable as $$
begin
  if not public.es_admin() then raise exception 'Solo para administración'; end if;
  return query
    select u.id, u.email::text, u.created_at, u.last_sign_in_at, u.email_confirmed_at,
           a.id, a.config, a.pausado, a.cambios, a.creado, a.actualizado, ad.rol
    from auth.users u
    left join public.agentes a on a.user_id = u.id
    left join public.admins ad on ad.user_id = u.id
    order by u.created_at desc;
end $$;
revoke all on function public.admin_usuarios() from public, anon;
grant execute on function public.admin_usuarios() to authenticated;

-- Interruptor del panel: dar o quitar el permiso de solo lectura. Solo la admin total.
-- Nunca toca a una admin total (ni a sí misma).
create or replace function public.admin_poner_lector(objetivo uuid, activar boolean) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin_total() then raise exception 'Solo la administradora principal puede hacer esto'; end if;
  if exists (select 1 from public.admins where user_id = objetivo and rol = 'total') then
    raise exception 'Esa cuenta ya es administradora total';
  end if;
  if activar then
    insert into public.admins (user_id, rol) values (objetivo, 'lector') on conflict (user_id) do nothing;
    return 'lector';
  else
    delete from public.admins where user_id = objetivo and rol = 'lector';
    return 'ninguno';
  end if;
end $$;
revoke all on function public.admin_poner_lector(uuid, boolean) from public, anon;
grant execute on function public.admin_poner_lector(uuid, boolean) to authenticated;

select email, rol from public.admins join auth.users on auth.users.id = admins.user_id;
