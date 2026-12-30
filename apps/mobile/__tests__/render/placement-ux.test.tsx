import AsyncStorage from "@react-native-async-storage/async-storage";
import { Alert, TextInput } from "react-native";
import { act } from "react-test-renderer";
import Placement from "../../app/placement";
import { hydrateLocale, setLocale, t } from "../../lib/i18n";
import { render, flush, hasText, hasLabel, press, isDisabled } from "../../test-utils/rtr";

const mockRouter = { replace: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: require("react-native").View }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("react-native-reanimated", () => ({ __esModule: true, default: { View: require("react-native").View }, useSharedValue: (value: number) => require("react").useRef({ value }).current, useAnimatedStyle: (fn: () => unknown) => fn(), withTiming: (v: number) => v, Easing: { out: () => undefined, cubic: undefined } }));
jest.mock("../../lib/feedback", () => ({ hapticImpact: jest.fn(), hapticSelection: jest.fn(), hapticSuccess: jest.fn(), hapticForScore: jest.fn() }));
jest.mock("../../lib/analytics", () => ({ trackEvent: jest.fn(async () => {}) }));
jest.mock("../../lib/onboarding-finalize", () => ({ finalizeOnboarding: jest.fn(async () => {}) }));
jest.mock("../../lib/local-progress", () => ({ getInterests: jest.fn(async () => []) }));
jest.mock("../../lib/onboarding-intro", () => ({ pickOnboardingScenarioId: () => "first" }));
jest.mock("../../lib/notify-opt-in", () => ({ routeAfterOnboarding: async () => "/today" }));
jest.mock("../../components/exercises/PronouncePhrase", () => ({ PronouncePhrase: () => null }));
jest.mock("../../components/exercises/PlacementOpenResponse", () => ({ PlacementOpenResponse: () => null }));
jest.mock("../../lib/tts", () => ({ speak: jest.fn(async () => true) }));
jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
// Deterministic MCQ to test the real screen state transitions.
jest.mock("../../data/cefr-placement-bank", () => ({
  ...jest.requireActual("../../data/cefr-placement-bank"),
  pickQuestionFromLevel: () => ({ id: "b1.fixture", level: "B1", prompt: "First question?", options: ["correct choice", "wrong choice"], correct_index: 0, explanation_tr: "Açıklama" }),
}));
const key = "lafla.placement.state";
let mounted: Awaited<ReturnType<typeof render>> | undefined;
const getItem = AsyncStorage.getItem as jest.Mock;
const originalGetItem = getItem.getMockImplementation()!;
beforeEach(async () => { jest.clearAllMocks(); getItem.mockImplementation(originalGetItem); await AsyncStorage.clear(); await hydrateLocale(); await setLocale("tr"); });
afterEach(async () => { if (mounted) await act(async () => mounted?.unmount()); mounted = undefined; jest.useRealTimers(); jest.restoreAllMocks(); });

it("does not expose fresh questions while restoring an existing placement", async () => {
  let resolve!: (v: string | null) => void;
  getItem.mockImplementation((k, callback) => k === key
    ? new Promise((r) => { resolve = r; })
    : originalGetItem(k, callback));
  const r = mounted = await render(<Placement />);
  expect(hasText(r, t("common.loading"))).toBe(true);
  expect(hasLabel(r, "correct choice")).toBe(false);
  await act(async () => resolve(null)); await flush();
  expect(hasLabel(r, "correct choice")).toBe(true);
});

it("waits for the learner to read feedback instead of advancing on a timer", async () => {
  jest.useFakeTimers();
  const r = mounted = await render(<Placement />); await flush();
  await press(r, "wrong choice"); await press(r, t("placement.answer"));
  expect(hasText(r, "Açıklama")).toBe(true);
  expect(isDisabled(r, t("placement.next"))).toBe(false);
  await act(async () => { jest.advanceTimersByTime(5000); });
  expect(hasText(r, "Açıklama")).toBe(true);
  await press(r, t("placement.next")); await flush();
  expect(hasText(r, "Açıklama")).toBe(false);
  const stored = JSON.parse((await AsyncStorage.getItem(key))!);
  expect(stored.history).toHaveLength(1);
});

it("starts the second listening task with a fresh answer and replay control", async () => {
  await AsyncStorage.setItem(key, JSON.stringify({ phase: "listening", history: [], currentLevel: "B1", usedIds: [], mcqDerivedLevel: "B1", speakingScores: [100, 100], listeningScores: [], finalLevel: null }));
  const r = mounted = await render(<Placement />); await flush();
  await act(async () => { r.root.findAll((node) => node.type === TextInput)[0].props.onChangeText("Could you tell me where the nearest pharmacy is?"); });
  await press(r, t("exercise.check"));
  await press(r, `${t("common.continue")} →`); await flush();
  expect(r.root.findAll((node) => node.type === TextInput)[0].props.value).toBe("");
  expect(hasLabel(r, t("exercise.check"))).toBe(true);
  expect(isDisabled(r, t("exercise.listen_sentence"))).toBe(false);
});

it("offers a deliberate exit path in the oral test, with a confirmation", async () => {
  await AsyncStorage.setItem(key, JSON.stringify({ phase: "speaking", history: [], currentLevel: "B1", usedIds: [], mcqDerivedLevel: "B1", speakingScores: [], listeningScores: [], finalLevel: null }));
  const alert = jest.spyOn(Alert, "alert");
  const r = mounted = await render(<Placement />); await flush();
  expect(hasLabel(r, t("placement.exit_title"))).toBe(true);
  await press(r, t("placement.exit_title"));
  expect(alert).toHaveBeenCalledWith(t("placement.exit_title"), t("placement.exit_body"), expect.any(Array));
});

it("retains the saved snapshot if hydration read fails and exposes a safe retry", async () => {
  const saved = JSON.stringify({ phase: "speaking", history: [], currentLevel: "B1", usedIds: [], mcqDerivedLevel: "B1", speakingScores: [100], listeningScores: [], finalLevel: null });
  await AsyncStorage.setItem(key, saved);
  getItem.mockImplementationOnce(async () => { throw new Error("storage temporarily unavailable"); });
  const r = mounted = await render(<Placement />); await flush();
  expect(hasLabel(r, t("common.try_again"))).toBe(true);
  expect(hasLabel(r, "correct choice")).toBe(false);
  expect(await AsyncStorage.getItem(key)).toBe(saved);
  await press(r, t("common.try_again")); await flush();
  expect(hasText(r, t("placement.speaking_title"))).toBe(true);
  expect(hasText(r, t("placement.speaking_body", { current: "2", total: "2" }))).toBe(true);
});
