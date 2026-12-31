import { select, SupabaseError } from "./supabase-rest";

/**
 * Monotonic fence for whole-dataset rewrites such as the demo reset. This is
 * deliberately read on every cache access: a process-local memo would let one
 * warm instance keep serving the previous demo dataset.
 */
export async function loadDatasetGeneration(): Promise<number> {
  const rows = await select("token_dataset_generation", {
    select: "generation",
    filters: [["singleton", "eq", true]],
    limit: 1,
  });
  const generation = Number(rows[0]?.generation);

  if (!Number.isSafeInteger(generation) || generation < 1) {
    throw new SupabaseError("Dataset generation is not initialized", 500);
  }

  return generation;
}
