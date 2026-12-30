import { FlatList } from "react-native";
import { act } from "react-test-renderer";
import LeaderboardScreen from "../../app/leaderboard";
import { hydrateLocale, setLocale, t } from "../../lib/i18n";
import { supabase } from "../../lib/supabase";
import { byLabel, flush, hasText, isDisabled, press, render } from "../../test-utils/rtr";

jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn() }) }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: require("react-native").View }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("../../lib/supabase", () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: { getUser: jest.fn(async () => ({ data: { user: { id: "student-a" } } })) },
    rpc: jest.fn(),
  },
}));

// First render of the React Native VirtualizedList can initialize slow native mocks.
jest.setTimeout(30000);

const rpc = supabase.rpc as unknown as jest.Mock;
const oldRow = { id: "student-a", display_name: "Ada", total_xp: 120, current_streak: 1 };
const newRow = { id: "student-b", display_name: "Ece", total_xp: 240, current_streak: 2 };

let mounted: Awaited<ReturnType<typeof render>> | undefined;
beforeEach(async () => {
  // Settling locale hydration avoids a second mount-time fetch unrelated to
  // the refresh behavior under test.
  await hydrateLocale();
  await setLocale("tr");
  rpc.mockReset();
});
afterEach(async () => {
  if (mounted) await act(async () => mounted?.unmount());
  mounted = undefined;
});

it.each(["tr", "en"] as const)("retains earlier rows, exposes failed refresh, and replaces them after retry (%s)", async (locale) => {
  await setLocale(locale);
  rpc.mockResolvedValueOnce({ data: [oldRow], error: null });
  rpc.mockResolvedValueOnce({ data: null, error: { message: "offline" } });
  let resolve!: (v: unknown) => void;
  rpc.mockImplementationOnce(() => new Promise((res) => (resolve = res)));

  const screen = mounted = await render(<LeaderboardScreen />);
  await flush();
  expect(hasText(screen, "Ada")).toBe(true);
  expect(hasText(screen, t("leaderboard.refresh_error"))).toBe(false);

  const list = screen.root.findAll((n) => n.type === FlatList)[0]!;
  await act(async () => { await list.props.refreshControl.props.onRefresh(); });
  await flush();
  expect(hasText(screen, "Ada")).toBe(true);
  expect(hasText(screen, locale === "tr"
    ? "Sıralama güncellenemedi. Önceki sonuçlar gösteriliyor."
    : "The leaderboard could not refresh. Showing previous results.")).toBe(true);

  const retryLabel = t("leaderboard.retry_label");
  const retry = byLabel(screen, retryLabel)[0]!.props.onPress;
  await act(async () => {
    void retry();
    void retry();
  });
  expect(isDisabled(screen, retryLabel)).toBe(true);
  expect(hasText(screen, "Ada")).toBe(true);
  expect(hasText(screen, t("leaderboard.refresh_error"))).toBe(true);
  expect(rpc).toHaveBeenCalledTimes(3);

  await act(async () => { resolve({ data: [newRow], error: null }); });
  await flush();
  expect(hasText(screen, "Ada")).toBe(false);
  expect(hasText(screen, "Ece")).toBe(true);
  expect(hasText(screen, t("leaderboard.refresh_error"))).toBe(false);
});

it("shows initial load error without fabricating a leaderboard, then retries", async () => {
  rpc.mockResolvedValueOnce({ data: null, error: { message: "offline" } });
  rpc.mockResolvedValueOnce({ data: [newRow], error: null });

  const screen = mounted = await render(<LeaderboardScreen />);
  await flush();
  expect(hasText(screen, t("leaderboard.load_error"))).toBe(true);
  expect(hasText(screen, t("leaderboard.refresh_error"))).toBe(false);
  await press(screen, t("leaderboard.retry_label"));
  await flush();
  expect(hasText(screen, "Ece")).toBe(true);
  expect(hasText(screen, t("leaderboard.load_error"))).toBe(false);
});
