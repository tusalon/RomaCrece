import assert from "node:assert/strict";
import test from "node:test";
import { generateFreeWeeklyPlan, type RomaCreceData } from "../app/audit-model.ts";
import {
  addDeletedPlanned,
  forgetDeletedPlanned,
  localDataBelongsTo,
  markPendingSync,
  readDeletedPlanned,
  writeDataOwner,
} from "../app/offline-state.ts";
import { dedupeById, mergePendingData } from "../app/sync-merge.ts";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

const idea = (id: number, title = `Idea ${id}`) => ({ id, title }) as NonNullable<RomaCreceData["ideas"]>[number];
const planned = (id: number, title = `Plan ${id}`) => ({ id, title }) as NonNullable<RomaCreceData["plannedItems"]>[number];
const week = (weekStart: string, followers: number) => ({ weekStart, followers }) as NonNullable<RomaCreceData["weeklyMetrics"]>[number];
const base = (extra: Partial<RomaCreceData>) => ({ business: {}, answers: {}, audit: {}, ...extra }) as RomaCreceData;

test("con cambios sin enviar, lo local manda y lo creado en otro dispositivo se conserva", () => {
  const local = base({ ideas: [idea(1, "editada aquí")], plannedItems: [planned(10)], weeklyMetrics: [week("2026-12-28", 500)] });
  const cloud = base({
    ideas: [idea(1, "versión vieja"), idea(2)],
    plannedItems: [planned(10), planned(11)],
    weeklyMetrics: [week("2026-12-21", 400), week("2026-12-28", 450)],
  });
  const merged = mergePendingData(local, cloud);
  assert.deepEqual(merged.ideas?.map((item) => [item.id, item.title]), [[1, "editada aquí"], [2, "Idea 2"]]);
  assert.deepEqual(merged.plannedItems?.map((item) => item.id), [10, 11]);
  assert.deepEqual(merged.weeklyMetrics?.map((item) => [item.weekStart, item.followers]), [["2026-12-21", 400], ["2026-12-28", 500]]);
});

test("una publicación borrada aquí no vuelve desde la nube", () => {
  const merged = mergePendingData(base({ plannedItems: [planned(10)] }), base({ plannedItems: [planned(10), planned(11)] }), [11]);
  assert.deepEqual(merged.plannedItems?.map((item) => item.id), [10]);
});

test("sin datos en la nube se devuelven los locales, sin ids repetidos", () => {
  const merged = mergePendingData(base({ ideas: [idea(1), idea(1), idea(2)] }), null);
  assert.deepEqual(merged.ideas?.map((item) => item.id), [1, 2]);
  assert.deepEqual(dedupeById(undefined), []);
});

test("los borrados pendientes se guardan por usuaria y se olvidan solo los enviados", () => {
  const storage = memoryStorage();
  addDeletedPlanned("ana", [1, 2], storage);
  addDeletedPlanned("ana", [2, 3], storage);
  assert.deepEqual(readDeletedPlanned("ana", storage), [1, 2, 3]);
  assert.deepEqual(readDeletedPlanned("bea", storage), []);
  forgetDeletedPlanned("ana", [1, 2], storage);
  assert.deepEqual(readDeletedPlanned("ana", storage), [3]);
  forgetDeletedPlanned("ana", [3], storage);
  assert.deepEqual(readDeletedPlanned("ana", storage), []);
});

test("los datos del dispositivo solo valen para su dueña", () => {
  const storage = memoryStorage();
  // Versión anterior, sin dueña anotada: solo valen si la marca de pendientes es suya.
  assert.equal(localDataBelongsTo("ana", storage), false);
  markPendingSync("ana", storage);
  assert.equal(localDataBelongsTo("ana", storage), true);
  assert.equal(localDataBelongsTo("bea", storage), false);
  // Con dueña anotada manda la dueña, aunque la marca de pendientes sea de otra.
  writeDataOwner("bea", storage);
  assert.equal(localDataBelongsTo("bea", storage), true);
  assert.equal(localDataBelongsTo("ana", storage), false);
});

test("«Crear mi semana» nunca repite ids, con 2 a 5 días y con ideas ya guardadas", () => {
  const monday = new Date(2027, 0, 4, 10);
  for (const daysPerWeek of [2, 3, 4, 5] as const) {
    for (const seed of [1, 7, 1798800000000]) {
      const data = base({
        business: { name: "Salón", category: "Uñas", city: "La Habana", objective: "Atraer", instagram: "salon" } as RomaCreceData["business"],
        ideas: [idea(seed * 10), idea(seed * 10 + 1)],
        plannedItems: [],
      });
      const plan = generateFreeWeeklyPlan(data, { daysPerWeek, goal: "Atraer", time: "19:00", weekOffset: 0 }, monday, seed);
      const ideaIds = [...(data.ideas ?? []), ...plan.newIdeas].map((item) => item.id);
      assert.equal(new Set(ideaIds).size, ideaIds.length, `ideas repetidas con ${daysPerWeek} días y semilla ${seed}`);
      const itemIds = plan.newItems.map((item) => item.id);
      assert.equal(new Set(itemIds).size, itemIds.length, `publicaciones repetidas con ${daysPerWeek} días`);
      assert.equal(plan.newItems.length, daysPerWeek);
    }
  }
});
