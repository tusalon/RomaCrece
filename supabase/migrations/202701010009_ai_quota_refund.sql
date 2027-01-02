-- Devuelve un uso de IA del día cuando la generación falló: la clienta no pierde un uso por un
-- fallo de Gemini o de la red. Nunca baja de cero. No cambia tablas ni toca datos existentes.
-- Para deshacer: drop function public.romacrece_refund_ai_quota(uuid, text);
create or replace function public.romacrece_refund_ai_quota(p_negocio uuid, p_kind text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.romacrece_ai_usage
  set uses = uses - 1
  where negocio_id = p_negocio
    and day = (now() at time zone 'America/Havana')::date
    and kind = p_kind
    and uses > 0;
$$;

revoke all on function public.romacrece_refund_ai_quota(uuid, text) from public, anon, authenticated;
grant execute on function public.romacrece_refund_ai_quota(uuid, text) to service_role;
