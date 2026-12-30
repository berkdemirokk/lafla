import AsyncStorage from "@react-native-async-storage/async-storage";
import { act } from "react-test-renderer";
import { RoleplayChat } from "../../components/exercises/RoleplayChat";
import { speak, stop } from "../../lib/tts";
import { startListening } from "../../lib/speech-recognition";
import { hydrateLocale, setLocale, t } from "../../lib/i18n";
import { render, flush, press, hasLabel, byLabel } from "../../test-utils/rtr";

jest.mock("react-native-reanimated", () => ({
  __esModule: true,
  default: { View: require("react-native").View },
  useSharedValue: (value: number) => require("react").useRef({ value }).current,
  useAnimatedStyle: (fn: () => unknown) => fn(),
  withTiming: (v: number) => v,
  withRepeat: (v: number) => v,
  cancelAnimation: jest.fn(),
  Easing: { inOut: () => undefined, sin: undefined },
}));
jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("../../lib/analytics", () => ({ trackEvent: jest.fn(async () => {}) }));
jest.mock("../../lib/mistake-tracker", () => ({ recordUserText: jest.fn(async () => {}) }));
jest.mock("../../lib/tts", () => ({ speak: jest.fn(async () => true), stop: jest.fn() }));
jest.mock("../../lib/speech-recognition", () => ({
  isAvailable: jest.fn(async () => true),
  startListening: jest.fn(async () => {}),
  stopListening: jest.fn(async () => {}),
}));
jest.mock("../../lib/use-reduce-motion-preference", () => ({
  useReduceMotionPreference: () => true,
}));

let mounted: Awaited<ReturnType<typeof render>> | undefined;
const turns = [
  { speaker: "npc" as const, message: "What would you like?" },
  { speaker: "user" as const, acceptable_patterns: ["tea please"], model_answers: ["Tea please."] },
];

async function open() {
  mounted = await render(<RoleplayChat
    scenarioDescription="Order a drink"
    npcRole="Barista"
    setting="Cafe"
    turns={turns}
    onComplete={jest.fn()}
  />);
  await flush();
  return mounted;
}

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  await hydrateLocale();
  await setLocale("tr");
  jest.useFakeTimers();
});
afterEach(async () => {
  if (mounted) await act(async () => { mounted?.unmount(); });
  mounted = undefined;
  jest.useRealTimers();
});

it("reads the NPC opener after transitioning to the learner's turn", async () => {
  const r = await open();
  expect(hasLabel(r, t("roleplay.voice.start_label"))).toBe(true);
  await act(async () => { jest.advanceTimersByTime(700); });
  expect(speak).toHaveBeenCalledTimes(1);
  const npcLabel = byLabel(r, /what would you like\?/i)[0]!.props.accessibilityLabel as string;
  const visibleMessage = npcLabel.slice(`${t("roleplay.partner")}: `.length);
  expect(visibleMessage).toMatch(/what would you like\?/i);
  expect(speak).toHaveBeenCalledWith(visibleMessage, { npcRole: "Barista", setting: "Cafe" });
});

it("does not play a queued opener into a microphone that has already started", async () => {
  const r = await open();
  await press(r, t("roleplay.voice.start_label"));
  await act(async () => { jest.advanceTimersByTime(700); });
  expect(startListening).toHaveBeenCalledTimes(1);
  expect(speak).not.toHaveBeenCalled();
});

it("does not start queued speech after leaving the roleplay", async () => {
  await open();
  await act(async () => { mounted?.unmount(); });
  mounted = undefined;
  await act(async () => { jest.advanceTimersByTime(700); });
  expect(speak).not.toHaveBeenCalled();
  expect(stop).toHaveBeenCalled();
});
