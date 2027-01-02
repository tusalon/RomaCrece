import type { pendingPayload } from "./reels-picks.ts";
import { supabase } from "./supabase";

/**
 * Envía a la nube lo marcado y lo quitado. Si falla, lanza el error y todo queda pendiente.
 * Devuelve si el aviso al equipo salió de verdad: guardar la elección y avisar son dos pasos.
 */
export async function sendReelPicks(payload: ReturnType<typeof pendingPayload>): Promise<{ notified: boolean }> {
  if (!supabase) throw new Error("supabase_missing");
  const { data, error } = await supabase.functions.invoke("submit-reel-picks", { body: payload });
  if (error) throw error;
  return { notified: (data as { notified?: unknown } | null)?.notified === true };
}
