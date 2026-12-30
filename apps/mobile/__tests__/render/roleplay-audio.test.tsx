import { getScenario } from "../../lib/scenario";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act } from "react-test-renderer";
import { RoleplayChat } from "../../components/exercises/RoleplayChat";
import { speak, stop } from "../../lib/tts";
import { startListening } from "../../lib/speech-recognition";
import { hydrateLocale, setLocale, t } from "../../lib/i18n";
import { render, flush, press, hasLabel, hasText, byLabel } from "../../test-utils/rtr";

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

async function open(onComplete = jest.fn(), hardMode = false) {
  mounted = await render(<RoleplayChat
    scenarioDescription="Order a drink"
    npcRole="Barista"
    setting="Cafe"
    turns={turns}
    onComplete={onComplete} hardMode={hardMode}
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

async function sendText(r: Awaited<ReturnType<typeof open>>, value: string) {
  const field = r.root.findAll(n => n.props.accessibilityLabel === t("roleplay.answer_label") && !!n.props.onChangeText)[0]!;
  await act(async () => field.props.onChangeText(value));
  await press(r, t("roleplay.send"));
}

it("keeps a denied microphone distinct from silence and does not overwrite the voice preference", async () => {
  const r = await open();
  await press(r, t("roleplay.voice.start_label"));
  const opts = (startListening as jest.Mock).mock.calls[0][0];
  await act(async () => opts.onError(new Error("speech recognition permission denied")));
  expect(hasText(r, "Mikrofon veya konuşma tanıma izni kapalı")).toBe(true);
  expect(hasLabel(r, t("roleplay.switch_to_voice"))).toBe(true);
  expect(await AsyncStorage.getItem("lafla.roleplay.inputMode")).toBeNull();
  await act(async () => opts.onResult("Tea please", true));
  expect(hasLabel(r, t("roleplay.send"))).toBe(true);
});

it("offers a repair on a personal answer, preserving independent evidence and one completion", async () => {
  const done = jest.fn();
  const r = await open(done);
  await press(r, t("roleplay.write_answer"));
  await sendText(r, "purple train");
  expect(hasText(r, "Tea please.")).toBe(true);
  expect(hasLabel(r, "İlk cevabımla devam et")).toBe(true);
  await sendText(r, "Tea please");
  await press(r, /Devam →/);
  expect(done).toHaveBeenCalledTimes(1);
  expect(done.mock.calls[0][0]).toMatchObject({ user_responses: ["Tea please"], assisted_turns: 1, score: 100 });
  expect(done.mock.calls[0][0].mastery_score).toBeLessThan(80);
});

it("lets a learner keep the original answer without another recording", async () => {
  const done = jest.fn();
  const r = await open(done);
  await press(r, t("roleplay.voice.start_label"));
  const opts = (startListening as jest.Mock).mock.calls[0][0];
  await act(async () => opts.onResult("purple train", true));
  await press(r, "İlk cevabımla devam et");
  await press(r, /Devam →/);
  expect(done.mock.calls[0][0].user_responses).toEqual(["purple train"]);
});

it("does not reveal the answer in hard mode or silently discard short input", async () => {
  const r = await open(jest.fn(), true);
  expect(hasText(r, "Tea please.")).toBe(false);
  await press(r, t("roleplay.write_answer"));
  await sendText(r, "Tea");
  expect(hasText(r, /8 karakter/)).toBe(true);
  expect(hasLabel(r, t("roleplay.send"))).toBe(true);
});

async function restaurant(done: jest.Mock) {
  const scene = getScenario("order.restaurant.2.3")!;
  expect(scene.setup.length).toBeGreaterThan(0);
  expect(scene.recallQuiz).toBeNull();
  mounted = await render(<RoleplayChat scenarioDescription={scene.title} npcRole={scene.scene.npc_role} setting={scene.scene.setting}
    turns={scene.scene.turns} mode="multi-choice" lowPressure seed={scene.id} sceneLevel={scene.cefrLevel} userLevel="B1" onComplete={done} />);
  await flush();
  return mounted;
}

it("finishes the restaurant conversation by typing after denial and one assisted repair", async () => {
  const done = jest.fn();
  const r = await restaurant(done);
  await press(r, t("roleplay.voice.start_label"));
  await act(async () => (startListening as jest.Mock).mock.calls[0][0].onError(new Error("speech recognition permission denied")));
  await sendText(r, "Purple train");
  expect(hasLabel(r, "İlk cevabımla devam et")).toBe(true);
  await sendText(r, "Everything is great thanks");
  await sendText(r, "Could we get more bread please");
  await press(r, /Devam →/);
  expect(done).toHaveBeenCalledTimes(1);
  expect(done.mock.calls[0][0]).toMatchObject({
    user_responses: ["Everything is great thanks", "Could we get more bread please"],
    assisted_turns: 1,
  });
  expect(done.mock.calls[0][0].mastery_score).toBeLessThan(done.mock.calls[0][0].score);
});

it("ignores a duplicate final and cancels the next queued prompt before recording", async () => {
  const done = jest.fn();
  const r = await restaurant(done);
  await press(r, t("roleplay.voice.start_label"));
  const first = (startListening as jest.Mock).mock.calls[0][0];
  await act(async () => first.onResult("Everything is great thanks", true));
  await press(r, t("roleplay.voice.start_label"));
  await act(async () => {
    first.onResult("Everything is great thanks", true);
    jest.advanceTimersByTime(800);
  });
  expect(speak).not.toHaveBeenCalled();
  const second = (startListening as jest.Mock).mock.calls[1][0];
  await act(async () => second.onResult("Could we get more bread please", true));
  await press(r, /Devam →/);
  expect(done).toHaveBeenCalledTimes(1);
  expect(done.mock.calls[0][0].user_responses).toEqual(["Everything is great thanks", "Could we get more bread please"]);
});

it("makes prompt replay unavailable to VoiceOver while recording", async () => {
  const r = await open();
  await press(r, t("roleplay.voice.start_label"));
  const replay = byLabel(r, /what would you like\?/i)[0]!;
  expect(replay.props.accessibilityState?.disabled).toBe(true);
  expect(replay.props.disabled).toBe(true);
});

it("submits from the keyboard and reads one acknowledgement for the scripted reply", async () => {
  mounted = await render(<RoleplayChat
    scenarioDescription="Order a drink" npcRole="Barista" setting="Cafe"
    turns={[
      turns[0]!,
      { speaker: "user", acceptable_patterns: ["coffee"], model_answers: ["A coffee, please."] },
      { speaker: "npc", message: "Got it. Would you like milk?" },
      { speaker: "user", acceptable_patterns: ["yes"] },
    ]}
    onComplete={jest.fn()}
  />);
  await flush();
  await press(mounted, t("roleplay.write_answer"));
  const field = () => mounted!.root.findAll(n => n.props.testID === "roleplay-input" && n.props.onSubmitEditing)[0]!;
  expect(field().props.submitBehavior).toBe("submit");
  await act(async () => field().props.onChangeText("A coffee, please."));
  await act(async () => field().props.onSubmitEditing());
  await act(async () => { jest.advanceTimersByTime(700); });
  const reply = "Got it. Would you like milk?";
  expect(hasLabel(mounted, `${t("roleplay.partner")}: ${reply}`)).toBe(true);
  expect(speak).toHaveBeenCalledWith(reply, { npcRole: "Barista", setting: "Cafe" });
});
