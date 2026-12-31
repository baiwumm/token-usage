import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  onAuthStateChange: vi.fn(),
  getUser: vi.fn(),
}));
const invalidateAchievementsShared = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/browser", () => ({
  authBrowserClient: () => ({
    auth: {
      onAuthStateChange: auth.onAuthStateChange,
      getUser: auth.getUser,
    },
  }),
}));

vi.mock("@/lib/achievements/api", () => ({
  invalidateAchievementsShared,
}));

type AuthEvent =
  "INITIAL_SESSION" | "SIGNED_IN" | "SIGNED_OUT" | "USER_UPDATED";
type AuthSession = { user: { id: string; email: string } } | null;

describe("profile store achievement cache invalidation", () => {
  beforeEach(() => {
    vi.resetModules();
    auth.onAuthStateChange.mockReset();
    auth.getUser.mockReset().mockResolvedValue({
      data: { user: { id: "account-a", email: "a@example.test" } },
      error: null,
    });
    invalidateAchievementsShared.mockReset();
  });

  it("invalidates on initial session, sign-in and sign-out", async () => {
    let callback: (event: AuthEvent, session: AuthSession) => void = () => {};

    auth.onAuthStateChange.mockImplementation((listener) => {
      callback = listener;

      return { data: { subscription: { unsubscribe: () => {} } } };
    });

    const { useProfileStore } = await import("@/stores/profile-store");

    useProfileStore.getState().ensureLoaded();
    await vi.waitFor(() =>
      expect(useProfileStore.getState().loaded).toBe(true),
    );

    callback("INITIAL_SESSION", {
      user: { id: "account-a", email: "a@example.test" },
    });
    callback("SIGNED_IN", {
      user: { id: "account-b", email: "b@example.test" },
    });
    callback("SIGNED_OUT", null);

    expect(invalidateAchievementsShared).toHaveBeenCalledTimes(3);
  });

  it("does not invalidate for profile-only updates", async () => {
    let callback: (event: AuthEvent, session: AuthSession) => void = () => {};

    auth.onAuthStateChange.mockImplementation((listener) => {
      callback = listener;

      return { data: { subscription: { unsubscribe: () => {} } } };
    });

    const { useProfileStore } = await import("@/stores/profile-store");

    useProfileStore.getState().ensureLoaded();
    await vi.waitFor(() =>
      expect(useProfileStore.getState().loaded).toBe(true),
    );
    callback("USER_UPDATED", {
      user: { id: "account-a", email: "a@example.test" },
    });

    expect(invalidateAchievementsShared).not.toHaveBeenCalled();
  });
});
