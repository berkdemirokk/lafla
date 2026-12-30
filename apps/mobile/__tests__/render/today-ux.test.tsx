import { StyleSheet } from "react-native";
import { act } from "react-test-renderer";
import Today from "../../app/today";
import { hydrateLocale, setLocale, t } from "../../lib/i18n";
import { getOrCreateDailyPlan, getPlanSummary } from "../../lib/daily-plan";
import { getLocalProfile } from "../../lib/local-progress";
import { byLabel, flush, hasLabel, hasText, press, render } from "../../test-utils/rtr";

const mockPush = jest.fn();
const mockRouter = { push: mockPush, replace: jest.fn() };
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useFocusEffect: (cb: () => void | (() => void)) => require("react").useEffect(cb, [cb]),
}));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true, default: () => ({ width: 320, height: 568, scale: 2, fontScale: 2.25 }),
}));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: require("react-native").View }));
jest.mock("expo-image", () => ({ Image: require("react-native").View }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("react-native-reanimated", () => {
  const animation = { delay: () => animation, duration: () => animation };
  return {
    __esModule: true, default: { View: require("react-native").View }, FadeInDown: animation,
    useSharedValue: (value: number) => require("react").useRef({ value }).current,
    useAnimatedStyle: (fn: () => unknown) => fn(),
    cancelAnimation: jest.fn(), withTiming: (v: number) => v, withDelay: (_d: number, v: number) => v,
    withRepeat: (v: number) => v, withSequence: (...v: number[]) => v[0],
    Easing: { out: () => undefined, quad: undefined, cubic: undefined },
  };
});
jest.mock("../../components/Icon", () => ({ Icon: () => null }));
jest.mock("../../components/DailyWordsCard", () => ({ DailyWordsCard: () => null }));
jest.mock("../../components/TutorialOverlay", () => ({ TutorialOverlay: () => null }));
jest.mock("../../components/AdBanner", () => ({ AdBanner: () => null }));
jest.mock("../../components/TabBar", () => ({ TabBar: () => null }));
jest.mock("../../components/StreakRescueButton", () => ({ StreakRescueButton: () => null }));
jest.mock("../../lib/local-progress", () => ({ getLocalProfile: jest.fn() }));
jest.mock("../../lib/cefr-level", () => ({
  getCefrLevel: async () => "A1", checkErosionForUi: async () => ({ decayAmount: 0, daysIdle: 0, newLevel: null }),
}));
jest.mock("../../lib/streak-rescue", () => ({ getStreakRescueBannerState: async () => "none" }));
jest.mock("../../lib/srs-vocab", () => ({ getDueCount: async () => 0, getDueMinutes: async () => 0 }));
jest.mock("../../lib/daily-plan", () => ({ getOrCreateDailyPlan: jest.fn(), getPlanSummary: jest.fn() }));
jest.mock("../../lib/daily-diary", () => ({ getTodayEntry: async () => null }));
jest.mock("../../lib/tutorial-state", () => ({ hasSeenHomeTutorial: async () => true, markHomeTutorialSeen: async () => {} }));
jest.mock("../../lib/scene-cover-source", () => ({ getSceneCoverSpec: () => ({ fallbackSource: undefined }) }));
jest.mock("../../lib/scene-duration", () => ({ getSceneDisplayMinutes: () => 3 }));
jest.mock("../../lib/scene-counts", () => ({ SCENE_COUNT_DISPLAY: "971" }));
jest.mock("../../lib/notifications", () => ({ recordActive: async () => {} }));
jest.mock("../../lib/notify-opt-in", () => ({ getTodayNotifyOptInRoute: async () => null }));
jest.mock("../../lib/iap", () => ({ isPremium: async () => false }));
jest.mock("../../lib/free-tier", () => ({ getRemainingToday: jest.fn(async () => Infinity) }));
jest.mock("../../lib/rewarded", () => ({ isRewardedPremiumActive: async () => false, getRewardedExpiresAt: async () => null }));
jest.mock("../../lib/ads", () => ({ showRewardedAd: jest.fn() }));
jest.mock("../../lib/mistake-dna", () => ({ getMistakeDNA: async () => null }));
jest.mock("../../lib/use-reduce-motion-preference", () => ({ useReduceMotionPreference: () => true }));
jest.mock("../../lib/metrics", () => ({ getActiveDaysLast7: async () => 0 }));

jest.setTimeout(30000);
const mockPlan = getOrCreateDailyPlan as jest.Mock;
const mockSummary = getPlanSummary as jest.Mock;
const mockProfile = getLocalProfile as jest.Mock;
const scene = { lessonId: "first-speaking", title: "Sipariş ver", description: "Kafede konuş", cefrLevel: "A1" };
const summary = { total: 1, completed: 0, completedLessonIds: [], estimatedMin: 3, isComplete: false };
let mounted: Awaited<ReturnType<typeof render>> | undefined;

beforeEach(async () => {
  await hydrateLocale(); await setLocale("tr");
  jest.clearAllMocks();
  mockProfile.mockResolvedValue(null);
  mockPlan.mockResolvedValue([scene]);
  mockSummary.mockResolvedValue(summary);
});
afterEach(async () => {
  if (mounted) await act(async () => mounted?.unmount());
  mounted = undefined;
});

it("reserves the first practice card while loading, then starts the actual next scene", async () => {
  let resolve!: (v: unknown) => void;
  mockProfile.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
  const screen = mounted = await render(<Today />);
  expect(hasText(screen, "Bugünkü konuşma planın hazırlanıyor…")).toBe(true);
  expect(hasLabel(screen, t("today.open_feed"))).toBe(true);
  await act(async () => { resolve(null); });
  await flush(10);
  expect(hasText(screen, "Bugünkü konuşma planın hazırlanıyor…")).toBe(false);
  await press(screen, t("today.start_scene", { scene: scene.title }));
  expect(mockPush).toHaveBeenCalledWith("/scenario/first-speaking");
});

it("shows a retry and feed escape when the initial local read fails", async () => {
  mockProfile.mockRejectedValueOnce(new Error("storage unavailable"));
  const screen = mounted = await render(<Today />);
  await flush(10);
  expect(hasText(screen, t("common.load_error_title"))).toBe(true);
  expect(hasLabel(screen, t("today.open_feed"))).toBe(true);
  await press(screen, t("common.try_again"));
  await flush(10);
  expect(hasLabel(screen, t("today.start_scene", { scene: scene.title }))).toBe(true);
});

it("does not present a scene from a partial plan result and retries safely", async () => {
  mockSummary.mockRejectedValueOnce(new Error("summary unavailable"));
  const screen = mounted = await render(<Today />);
  await flush(10);
  expect(hasText(screen, t("common.load_error_title"))).toBe(true);
  expect(hasLabel(screen, t("today.start_scene", { scene: scene.title }))).toBe(false);
  await press(screen, t("common.try_again"));
  await flush(10);
  expect(hasLabel(screen, t("today.start_scene", { scene: scene.title }))).toBe(true);
});

it("uses full-width expandable tools at narrow width and large text", async () => {
  const screen = mounted = await render(<Today />);
  await flush(10);
  const tile = byLabel(screen, t("today.vocab_review"))[0]!;
  const style = StyleSheet.flatten(tile.props.style({ pressed: false }));
  expect(style.alignSelf).toBe("stretch");
  expect(style.aspectRatio).toBeUndefined();
  expect(style.minHeight).toBeGreaterThanOrEqual(44);
  expect(style.flexDirection).toBe("row");
  expect(style.height).toBeUndefined();
  expect(screen.root.findAll(n => n.props.testID === "today-cover")).toHaveLength(0);
  expect(screen.root.findAll(n => n.props.testID === "practice-list").length).toBeGreaterThan(0);
  await press(screen, t("today.vocab_review"));
  expect(mockPush).toHaveBeenCalledWith("/review");
});

it("surfaces real plan completion before the next scene and leaves secondary practice available", async () => {
  mockPlan.mockResolvedValue([scene, { ...scene, lessonId: "second-speaking", title: "İkinci sahne" }]);
  mockSummary.mockResolvedValue({ ...summary, total: 2, completed: 1, completedLessonIds: [scene.lessonId] });
  const screen = mounted = await render(<Today />);
  await flush(10);
  const progress = screen.root.findAll(n => n.props.accessibilityRole === "progressbar" && n.props.accessibilityLabel === t("today.plan_progress_label"))[0];
  expect(progress?.props.accessibilityValue).toMatchObject({ now: 1, max: 2 });
  expect(hasText(screen, t("today.practice_tools"))).toBe(true);
  expect(hasLabel(screen, t("today.start_scene", { scene: "İkinci sahne" }))).toBe(true);
  await press(screen, t("today.open_mistake_coach"));
  expect(mockPush).toHaveBeenCalledWith("/mistake-coach");
});

it("shows the actual remaining free allowance and never invents a quota for unknown access", async () => {
  const remaining = require("../../lib/free-tier").getRemainingToday as jest.Mock;
  remaining.mockResolvedValueOnce(2);
  const r = mounted = await render(<Today />);
  await flush(10);
  expect(hasText(r, "Bugün 2 ücretsiz sahnen kaldı")).toBe(true);
  await act(async () => r.unmount());
  remaining.mockResolvedValueOnce(Infinity);
  mounted = await render(<Today />);
  await flush(10);
  expect(hasText(mounted, /ücretsiz sahne/)).toBe(false);
});
