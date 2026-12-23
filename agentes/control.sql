-- Centro de control de Administración (se ejecuta una vez en Supabase → SQL Editor; se puede repetir sin problema).
-- Añade: abrir/cerrar registros con máximo de agentes, parada de emergencia de compras, historial,
-- borrar cuentas (la propia o, la administradora principal, la de otro) y correos ocultos para los de solo lectura.
begin;

-- 1) Ajustes generales: una sola fila
create table if not exists public.ajustes (
  id int primary key default 1 check (id = 1),
  registro_abierto boolean not null default true,
  max_agentes int not null default 50 check (max_agentes between 1 and 1000),
  compras_pausadas boolean not null default false,
  actualizado timestamptz not null default now()
);
insert into public.ajustes (id) values (1) on conflict (id) do nothing;
alter table public.ajustes enable row level security;
drop policy if exists "admin ve ajustes" on public.ajustes;
drop policy if exists "admin total cambia ajustes" on public.ajustes;
create policy "admin ve ajustes" on public.ajustes for select to authenticated using (public.es_admin());
create policy "admin total cambia ajustes" on public.ajustes for update to authenticated using (public.es_admin_total()) with check (public.es_admin_total());
revoke all on public.ajustes from anon, authenticated;
grant select, update on public.ajustes to authenticated;
grant select on public.ajustes to service_role;

-- 2) Historial: quién hizo qué y cuándo. Nunca guarda correos. Nadie lo puede editar desde la web.
create table if not exists public.historial (
  id bigint generated always as identity primary key,
  cuando timestamptz not null default now(),
  quien text not null,
  accion text not null,
  detalle text not null default ''
);
alter table public.historial enable row level security;
drop policy if exists "admin ve historial" on public.historial;
create policy "admin ve historial" on public.historial for select to authenticated using (public.es_admin());
revoke all on public.historial from anon, authenticated;
grant select on public.historial to authenticated;

-- 3) Bajas: solo el identificador del agente, para que el robot retire su cartera de la web
create table if not exists public.bajas (agente_id uuid primary key, cuando timestamptz not null default now());
alter table public.bajas enable row level security;
revoke all on public.bajas from anon, authenticated;
grant select on public.bajas to service_role;

create or replace function public.apuntar(quien text, accion text, detalle text) returns void
language sql security definer set search_path = public as $$
  insert into public.historial (quien, accion, detalle) values (quien, accion, left(coalesce(detalle, ''), 200));
$$;
revoke all on function public.apuntar(text, text, text) from public, anon, authenticated;

create or replace function public.ajustes_al_cambiar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.id := 1; new.actualizado := now();
  if new.compras_pausadas is distinct from old.compras_pausadas then
    perform public.apuntar('Administración', case when new.compras_pausadas then 'Parada de emergencia activada' else 'Compras reanudadas' end, 'Todas las carteras');
  end if;
  if new.registro_abierto is distinct from old.registro_abierto then
    perform public.apuntar('Administración', case when new.registro_abierto then 'Registro abierto' else 'Registro cerrado' end, '');
  end if;
  if new.max_agentes is distinct from old.max_agentes then
    perform public.apuntar('Administración', 'Máximo de agentes', old.max_agentes || ' → ' || new.max_agentes);
  end if;
  return new;
end $$;
drop trigger if exists ajustes_al_cambiar on public.ajustes;
create trigger ajustes_al_cambiar before update on public.ajustes for each row execute function public.ajustes_al_cambiar();

create or replace function public.agentes_al_apuntar() returns trigger
language plpgsql security definer set search_path = public as $$
declare nombre text; quien text;
begin
  nombre := '«' || coalesce(case when tg_op = 'DELETE' then old.config->>'nombre' else new.config->>'nombre' end, '?') || '»';
  quien := case when auth.uid() is null then 'Sistema'
                when tg_op <> 'INSERT' and auth.uid() <> old.user_id and public.es_admin_total() then 'Administración'
                else 'Su dueño' end;
  if tg_op = 'INSERT' then
    perform public.apuntar(quien, 'Agente creado', nombre);
  elsif tg_op = 'DELETE' then
    insert into public.bajas (agente_id) values (old.id) on conflict do nothing;
    perform public.apuntar(quien, 'Cuenta y agente borrados', nombre);
  else
    if new.config is distinct from old.config then perform public.apuntar(quien, 'Parámetros cambiados', nombre); end if;
    if new.aprobado is distinct from old.aprobado then perform public.apuntar('Administración', case when new.aprobado then 'Agente activado' else 'Agente desactivado' end, nombre); end if;
    if new.pausado is distinct from old.pausado then perform public.apuntar('Administración', case when new.pausado then 'Agente en pausa' else 'Agente reanudado' end, nombre); end if;
    if new.foto is distinct from old.foto and quien = 'Administración' then perform public.apuntar(quien, 'Foto quitada', nombre); end if;
  end if;
  return null;
end $$;
drop trigger if exists agentes_al_apuntar on public.agentes;
create trigger agentes_al_apuntar after insert or update or delete on public.agentes for each row execute function public.agentes_al_apuntar();

-- 4) Registro abierto o cerrado, con un máximo de agentes. Lo comprueba la base de datos, no solo la página.
create or replace function public.estado_registro() returns jsonb
language sql security definer set search_path = public stable as $$
  select jsonb_build_object('abierto', a.registro_abierto and n.total < a.max_agentes,
                            'motivo', case when not a.registro_abierto then 'cerrado' when n.total >= a.max_agentes then 'lleno' else '' end)
  from public.ajustes a, (select count(*) as total from public.agentes) n where a.id = 1;
$$;
revoke all on function public.estado_registro() from public;
grant usage on schema public to anon;
grant execute on function public.estado_registro() to anon, authenticated;

create or replace function public.registro_al_crear() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not (public.estado_registro()->>'abierto')::boolean then raise exception 'REGISTRO_CERRADO'; end if;
  return new;
end $$;
revoke all on function public.registro_al_crear() from public, anon, authenticated;
drop trigger if exists registro_al_crear on auth.users;
create trigger registro_al_crear before insert on auth.users for each row execute function public.registro_al_crear();

create or replace function public.agentes_tope() returns trigger
language plpgsql security definer set search_path = public as $$
declare tope int;
begin
  if public.es_admin_total() then return new; end if;
  select max_agentes into tope from public.ajustes where id = 1 for update;   -- de uno en uno: dos altas a la vez no se cuelan
  if (select count(*) from public.agentes) >= tope then raise exception 'AGENTES_AL_MAXIMO'; end if;
  return new;
end $$;
drop trigger if exists agentes_tope on public.agentes;
create trigger agentes_tope before insert on public.agentes for each row execute function public.agentes_tope();

-- 5) Borrar cuentas. Al borrar el usuario se borra también su agente (y el robot retira su cartera).
create or replace function public.borrar_mi_cuenta() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Primero tienes que entrar'; end if;
  if public.es_admin_total() then raise exception 'La cuenta de administración principal no se puede borrar desde la web'; end if;
  if not exists (select 1 from public.agentes where user_id = auth.uid()) then
    perform public.apuntar('Su dueño', 'Cuenta borrada', 'Sin agente');
  end if;
  delete from auth.users where id = auth.uid();
end $$;
revoke all on function public.borrar_mi_cuenta() from public, anon;
grant execute on function public.borrar_mi_cuenta() to authenticated;

create or replace function public.admin_borrar_usuario(objetivo uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin_total() then raise exception 'Solo la administradora principal puede hacer esto'; end if;
  if exists (select 1 from public.admins where user_id = objetivo and rol = 'total') then
    raise exception 'Una cuenta de administración principal no se puede borrar desde la web';
  end if;
  if not exists (select 1 from public.agentes where user_id = objetivo) then
    perform public.apuntar('Administración', 'Cuenta borrada', 'Sin agente');
  end if;
  delete from auth.users where id = objetivo;
end $$;
revoke all on function public.admin_borrar_usuario(uuid) from public, anon;
grant execute on function public.admin_borrar_usuario(uuid) to authenticated;

-- 6) El permiso de solo lectura queda apuntado en el historial
create or replace function public.admin_poner_lector(objetivo uuid, activar boolean) returns text
language plpgsql security definer set search_path = public as $$
declare nombre text;
begin
  if not public.es_admin_total() then raise exception 'Solo la administradora principal puede hacer esto'; end if;
  if exists (select 1 from public.admins where user_id = objetivo and rol = 'total') then
    raise exception 'Esa cuenta ya es administradora total';
  end if;
  select coalesce('Dueño de «' || (config->>'nombre') || '»', 'Usuario sin agente') into nombre from public.agentes where user_id = objetivo;
  nombre := coalesce(nombre, 'Usuario sin agente');
  if activar then
    insert into public.admins (user_id, rol) values (objetivo, 'lector') on conflict (user_id) do nothing;
    perform public.apuntar('Administración', 'Acceso de solo lectura dado', nombre);
    return 'lector';
  else
    delete from public.admins where user_id = objetivo and rol = 'lector';
    perform public.apuntar('Administración', 'Acceso de solo lectura quitado', nombre);
    return 'ninguno';
  end if;
end $$;
revoke all on function public.admin_poner_lector(uuid, boolean) from public, anon;
grant execute on function public.admin_poner_lector(uuid, boolean) to authenticated;

-- 7) Lista de usuarios: el correo solo lo recibe la administradora principal
drop function if exists public.admin_usuarios();
create function public.admin_usuarios()
returns table (user_id uuid, email text, alta timestamptz, ultimo_acceso timestamptz, confirmado timestamptz,
               agente_id uuid, config jsonb, pausado boolean, cambios int, agente_creado timestamptz, agente_editado timestamptz,
               rol text, aprobado boolean, privacidad text, foto text)
language plpgsql security definer set search_path = public, auth stable as $$
declare total boolean := public.es_admin_total();
begin
  if not public.es_admin() then raise exception 'Solo para administración'; end if;
  return query
    select u.id, case when total then u.email::text end, u.created_at, u.last_sign_in_at, u.email_confirmed_at,
           a.id, a.config, a.pausado, a.cambios, a.creado, a.actualizado, ad.rol, a.aprobado,
           u.raw_user_meta_data->>'acepta_privacidad', a.foto
    from auth.users u
    left join public.agentes a on a.user_id = u.id
    left join public.admins ad on ad.user_id = u.id
    order by u.created_at desc;
end $$;
revoke all on function public.admin_usuarios() from public, anon;
grant execute on function public.admin_usuarios() to authenticated;

commit;
select registro_abierto, max_agentes, compras_pausadas, (select count(*) from public.agentes) as agentes, (select count(*) from auth.users) as usuarios from public.ajustes;
