-- Aprobación de agentes por la administración (se ejecuta una vez en Supabase → SQL Editor).
-- Un agente nuevo nace "pendiente": el robot no le crea cartera hasta que la administradora lo activa.
alter table public.agentes add column if not exists aprobado boolean not null default false;
update public.agentes set aprobado = true where aprobado = false and creado < now();   -- los que ya existían, activos

create or replace function public.agentes_al_crear() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.pausado := false; new.cambios := 0; new.creado := now(); new.actualizado := now();
  new.aprobado := public.es_admin_total();        -- los de la administradora principal, ya activos
  return new;
end $$;

create or replace function public.agentes_al_editar() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.config is distinct from old.config then
    new.cambios := old.cambios + 1; new.actualizado := now();
  else
    new.cambios := old.cambios;
  end if;
  new.user_id := old.user_id; new.creado := old.creado;
  if auth.role() = 'authenticated' and not public.es_admin_total() then
    new.pausado := old.pausado;      -- solo la administradora pausa
    new.aprobado := old.aprobado;    -- y solo ella activa
  end if;
  return new;
end $$;

-- Lista de administración: ahora con "aprobado" y la aceptación de la política de privacidad
drop function if exists public.admin_usuarios();
create function public.admin_usuarios()
returns table (user_id uuid, email text, alta timestamptz, ultimo_acceso timestamptz, confirmado timestamptz,
               agente_id uuid, config jsonb, pausado boolean, cambios int, agente_creado timestamptz, agente_editado timestamptz,
               rol text, aprobado boolean, privacidad text)
language plpgsql security definer set search_path = public, auth stable as $$
begin
  if not public.es_admin() then raise exception 'Solo para administración'; end if;
  return query
    select u.id, u.email::text, u.created_at, u.last_sign_in_at, u.email_confirmed_at,
           a.id, a.config, a.pausado, a.cambios, a.creado, a.actualizado, ad.rol, a.aprobado,
           u.raw_user_meta_data->>'acepta_privacidad'
    from auth.users u
    left join public.agentes a on a.user_id = u.id
    left join public.admins ad on ad.user_id = u.id
    order by u.created_at desc;
end $$;
revoke all on function public.admin_usuarios() from public, anon;
grant execute on function public.admin_usuarios() to authenticated;

select a.aprobado, a.config->>'nombre' as agente from public.agentes a order by a.creado;
