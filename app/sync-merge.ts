import type { RomaCreceData } from "./audit-model.ts";

/** Se queda con el primer elemento de cada id: dos filas con el mismo id bloquean el guardado. */
export function dedupeById<Item extends { id: number }>(items: Item[] | undefined): Item[] {
  const seen = new Set<number>();
  return (items ?? []).filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

/**
 * Une los datos del dispositivo (con cambios sin enviar) con los de la nube.
 * Lo local manda cuando los dos tienen lo mismo; lo que solo está en la nube (creado en otro
 * dispositivo) se conserva, salvo las publicaciones que la usuaria borró aquí.
 */
export function mergePendingData(local: RomaCreceData, cloud: RomaCreceData | null, deletedPlannedIds: number[] = []): RomaCreceData {
  const localIdeas = dedupeById(local.ideas);
  const localPlanned = dedupeById(local.plannedItems);
  if (!cloud) return { ...local, ideas: localIdeas, plannedItems: localPlanned };

  const ideaIds = new Set(localIdeas.map((idea) => idea.id));
  const plannedIds = new Set(localPlanned.map((item) => item.id));
  const deleted = new Set(deletedPlannedIds);
  const localWeeks = new Set((local.weeklyMetrics ?? []).map((week) => week.weekStart));

  return {
    ...local,
    aiAnalysis: local.aiAnalysis ?? cloud.aiAnalysis,
    ideas: [...localIdeas, ...dedupeById(cloud.ideas).filter((idea) => !ideaIds.has(idea.id))],
    plannedItems: [
      ...localPlanned,
      ...dedupeById(cloud.plannedItems).filter((item) => !plannedIds.has(item.id) && !deleted.has(item.id)),
    ],
    weeklyMetrics: [
      ...(local.weeklyMetrics ?? []),
      ...(cloud.weeklyMetrics ?? []).filter((week) => !localWeeks.has(week.weekStart)),
    ].sort((a, b) => a.weekStart.localeCompare(b.weekStart)),
  };
}
