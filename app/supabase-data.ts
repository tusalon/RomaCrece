import type { User } from "@supabase/supabase-js";
import { normalizeAuditAnswers, weekStartFromOffset, type RomaCreceData } from "./audit-model";
import { supabase } from "./supabase";
import { dedupeById } from "./sync-merge.ts";

type BusinessRow = RomaCreceData["business"] & { id: string };

export async function loadCloudData(user: User): Promise<RomaCreceData | null> {
  if (!supabase) return null;

  const { data: business, error: businessError } = await supabase
    .from("businesses")
    .select("id,name,category,city,objective,instagram")
    .eq("owner_id", user.id)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle<BusinessRow>();

  if (businessError) throw businessError;
  if (!business) return null;

  const [auditResponse, ideasResponse, plannerResponse, aiResponse, weeklyResponse] = await Promise.all([
    supabase
      .from("audit_snapshots")
      .select("score,answers,categories,recommendations,audited_at")
      .eq("business_id", business.id)
      .order("audited_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("content_ideas")
      .select("client_id,format,goal,title,hook,script,caption,hashtags,reason,potential,color,saved,feedback,feedback_reason,created_at")
      .eq("business_id", business.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("planned_content")
      .select("client_id,week_offset,week_start,source_idea_client_id,day_index,publish_time,format,title,status,color")
      .eq("business_id", business.id),
    supabase
      .from("ai_audits")
      .select("analysis")
      .eq("business_id", business.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("weekly_metrics")
      .select("id,week_start,followers,reach,profile_visits,likes,comments,saves,messages,bookings,posts,reels,stories,best_post,best_planned_content_client_id,updated_at")
      .eq("business_id", business.id)
      .order("week_start", { ascending: true }),
  ]);

  if (auditResponse.error) throw auditResponse.error;
  if (ideasResponse.error) throw ideasResponse.error;
  if (plannerResponse.error) throw plannerResponse.error;
  if (aiResponse.error && aiResponse.error.code !== "PGRST205") throw aiResponse.error;
  if (weeklyResponse.error && weeklyResponse.error.code !== "PGRST205") throw weeklyResponse.error;
  if (!auditResponse.data) return null;

  return {
    business: {
      name: business.name,
      category: business.category,
      city: business.city,
      objective: business.objective,
      instagram: business.instagram,
    },
    answers: normalizeAuditAnswers(auditResponse.data.answers),
    audit: {
      score: auditResponse.data.score,
      categories: auditResponse.data.categories,
      recommendations: auditResponse.data.recommendations,
      createdAt: auditResponse.data.audited_at,
    },
    aiAnalysis: aiResponse.data?.analysis ?? undefined,
    ideas: (ideasResponse.data ?? []).map((idea) => ({
      id: idea.client_id,
      format: idea.format,
      goal: idea.goal,
      title: idea.title,
      hook: idea.hook,
      script: idea.script,
      caption: idea.caption,
      hashtags: idea.hashtags,
      reason: idea.reason,
      score: idea.potential,
      color: idea.color,
      saved: idea.saved,
      feedback: idea.feedback ?? null,
      feedbackReason: idea.feedback_reason ?? "",
      createdAt: idea.created_at,
    })),
    plannedItems: (plannerResponse.data ?? []).map((item) => ({
      id: item.client_id,
      week: item.week_offset,
      weekStart: item.week_start ?? undefined,
      sourceIdeaId: item.source_idea_client_id ?? null,
      day: item.day_index,
      time: item.publish_time,
      format: item.format,
      title: item.title,
      status: item.status,
      color: item.color,
    })),
    weeklyMetrics: (weeklyResponse.data ?? []).map((item) => ({
      id: item.id,
      weekStart: item.week_start,
      followers: item.followers,
      reach: item.reach,
      profileVisits: item.profile_visits,
      likes: item.likes,
      comments: item.comments,
      saves: item.saves,
      messages: item.messages,
      bookings: item.bookings,
      posts: item.posts,
      reels: item.reels,
      stories: item.stories,
      bestPost: item.best_post,
      bestPlannedContentId: item.best_planned_content_client_id ?? null,
      updatedAt: item.updated_at,
    })),
  } as RomaCreceData;
}

/**
 * Guarda los datos en la nube. Nunca borra «lo que no está en este dispositivo»: solo las
 * publicaciones cuyo id llega en deletedPlannedIds (las que la usuaria borró aquí). Así un
 * dispositivo con datos viejos, o un guardado que se cruza con otro, no elimina nada ajeno.
 */
export async function saveCloudData(user: User, data: RomaCreceData, deletedPlannedIds: number[] = []): Promise<void> {
  if (!supabase) return;

  // El salón de la usuaria es siempre el mismo aunque cambie su @ de Instagram: se actualiza
  // su fila en vez de crear otra (antes el historial quedaba colgando de la fila antigua).
  const { data: existing, error: existingError } = await supabase
    .from("businesses")
    .select("id")
    .eq("owner_id", user.id)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existingError) throw existingError;

  let businessId: string;
  const businessRow = { owner_id: user.id, ...data.business, updated_at: new Date().toISOString() };
  const updated = existing
    ? await supabase.from("businesses").update(businessRow).eq("id", existing.id).select("id").single()
    : null;
  if (updated && !updated.error) {
    businessId = updated.data.id;
  } else if (updated && updated.error.code !== "23505") {
    throw updated.error;
  } else {
    // Primera vez, o ya tenía otra fila con ese mismo Instagram.
    const { data: business, error: businessError } = await supabase
      .from("businesses")
      .upsert(businessRow, { onConflict: "owner_id,instagram" })
      .select("id")
      .single();
    if (businessError) throw businessError;
    businessId = business.id;
  }

  const { data: latestAudit, error: latestAuditError } = await supabase
    .from("audit_snapshots")
    .select("audited_at")
    .eq("business_id", businessId)
    .order("audited_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestAuditError) throw latestAuditError;
  // Se comparan como fechas: la nube devuelve «+00:00» y el dispositivo escribe «Z». Solo se
  // guarda una auditoría más nueva que la última: un dispositivo atrasado no añade copias viejas.
  const sameAudit = latestAudit?.audited_at
    && Date.parse(latestAudit.audited_at) >= Date.parse(data.audit.createdAt);
  if (!sameAudit) {
    const { error: auditError } = await supabase.from("audit_snapshots").insert({
      business_id: businessId,
      owner_id: user.id,
      score: data.audit.score,
      answers: data.answers,
      categories: data.audit.categories,
      recommendations: data.audit.recommendations,
      audited_at: data.audit.createdAt,
    });
    if (auditError) throw auditError;
  }

  // Los ids repetidos se quitan antes de enviar: dos filas iguales en un mismo envío hacen
  // fallar el guardado entero. Las ideas no se borran nunca (no hay botón para ello).
  const ideas = dedupeById(data.ideas);
  const plannedItems = dedupeById(data.plannedItems);

  if (ideas.length) {
    const { error } = await supabase.from("content_ideas").upsert(ideas.map((idea) => ({
      business_id: businessId,
      owner_id: user.id,
      client_id: idea.id,
      format: idea.format,
      goal: idea.goal,
      title: idea.title,
      hook: idea.hook,
      script: idea.script,
      caption: idea.caption,
      hashtags: idea.hashtags,
      reason: idea.reason,
      potential: idea.score,
      color: idea.color,
      saved: idea.saved,
      feedback: idea.feedback ?? null,
      feedback_reason: idea.feedbackReason ?? "",
      created_at: idea.createdAt,
    })), { onConflict: "business_id,client_id" });
    if (error) throw error;
  }
  if (plannedItems.length) {
    const { error } = await supabase.from("planned_content").upsert(plannedItems.map((item) => ({
      business_id: businessId,
      owner_id: user.id,
      client_id: item.id,
      week_offset: item.week ?? 0,
      week_start: item.weekStart ?? weekStartFromOffset(item.week ?? 0),
      source_idea_client_id: item.sourceIdeaId ?? null,
      day_index: item.day,
      publish_time: item.time,
      format: item.format,
      title: item.title,
      status: item.status,
      color: item.color,
    })), { onConflict: "business_id,client_id" });
    if (error) throw error;
  }
  const keptIds = new Set(plannedItems.map((item) => item.id));
  const idsToDelete = deletedPlannedIds.filter((id) => Number.isFinite(id) && !keptIds.has(id));
  if (idsToDelete.length) {
    const { error } = await supabase.from("planned_content").delete().eq("business_id", businessId).in("client_id", idsToDelete);
    if (error) throw error;
  }

  if (data.weeklyMetrics?.length) {
    const { error } = await supabase.from("weekly_metrics").upsert(data.weeklyMetrics.map((item) => ({
      business_id: businessId,
      owner_id: user.id,
      week_start: item.weekStart,
      followers: item.followers,
      reach: item.reach,
      profile_visits: item.profileVisits,
      likes: item.likes,
      comments: item.comments,
      saves: item.saves,
      messages: item.messages,
      bookings: item.bookings,
      posts: item.posts,
      reels: item.reels,
      stories: item.stories,
      best_post: item.bestPost,
      best_planned_content_client_id: item.bestPlannedContentId ?? null,
      updated_at: item.updatedAt,
    })), { onConflict: "business_id,week_start" });
    if (error) throw error;
  }
}
