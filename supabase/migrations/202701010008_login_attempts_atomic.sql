-- Límite de intentos de acceso a RomaCrece, atómico.
-- Antes la función login-rservasroma leía el contador, comprobaba y después escribía: muchas
-- peticiones a la vez leían el mismo valor y pasaban todas. Ahora cada intento se anota aquí,
-- dentro de una sola transacción con bloqueo de fila, antes de comprobar la contraseña.
-- No cambia la tabla ni toca datos existentes.
-- Para deshacer: drop function public.romacrece_login_attempt(text, integer, integer);

create or replace function public.romacrece_login_attempt(p_identifier text, p_max integer, p_lock_minutes integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.romacrece_login_attempts%rowtype;
  v_count integer;
  v_first timestamptz;
  v_locked timestamptz;
begin
  -- Limpieza: contadores sin actividad desde hace más de un día.
  delete from public.romacrece_login_attempts where updated_at < now() - interval '1 day';

  insert into public.romacrece_login_attempts (identifier_hash, failure_count, first_failed_at, locked_until, updated_at)
  values (p_identifier, 0, now(), null, now())
  on conflict (identifier_hash) do nothing;

  select * into v_row
  from public.romacrece_login_attempts
  where identifier_hash = p_identifier
  for update;

  -- Bloqueado: no se cuenta ni se alarga el bloqueo.
  if v_row.locked_until is not null and v_row.locked_until > now() then
    return false;
  end if;

  if v_row.locked_until is not null
     or v_row.first_failed_at < now() - make_interval(mins => p_lock_minutes) then
    -- Bloqueo ya cumplido o ventana vencida: se empieza a contar de nuevo.
    v_count := 1;
    v_first := now();
  else
    v_count := v_row.failure_count + 1;
    v_first := v_row.first_failed_at;
  end if;

  if v_count > p_max then
    v_locked := now() + make_interval(mins => p_lock_minutes);
  end if;

  update public.romacrece_login_attempts
  set failure_count = v_count, first_failed_at = v_first, locked_until = v_locked, updated_at = now()
  where identifier_hash = p_identifier;

  return v_locked is null;
end;
$$;

revoke all on function public.romacrece_login_attempt(text, integer, integer) from public, anon, authenticated;
grant execute on function public.romacrece_login_attempt(text, integer, integer) to service_role;
