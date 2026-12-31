export interface DashboardAchievementReuseKey {
  timezone: string;
  version: string;
  generation: number;
}

export function canReuseDashboardAchievements(
  loaded: DashboardAchievementReuseKey | null,
  current: {
    force: boolean;
    hasPayload: boolean;
    generation: number;
    timezone: string;
    version: string | null;
  },
): boolean {
  return (
    !current.force &&
    current.hasPayload &&
    current.version != null &&
    loaded != null &&
    loaded.timezone === current.timezone &&
    loaded.version === current.version &&
    loaded.generation === current.generation
  );
}

export function shouldInvalidateDashboardAchievements(
  loaded: DashboardAchievementReuseKey | null,
  current: { force: boolean; version: string | null },
): boolean {
  return (
    current.force ||
    current.version == null ||
    (loaded != null && loaded.version !== current.version)
  );
}
