import { AppState } from "react-native";
import { act } from "react-test-renderer";

const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockPush = jest.fn();
let mockCanGoBack = true;
jest.mock("expo-router", () => ({
  useRouter: () => ({
    back: mockBack,
    replace: mockReplace,
    push: mockPush,
    canGoBack: () => mockCanGoBack,
  }),
  useFocusEffect: (cb: () => void | (() => void)) => {
    const React = require("react");
    React.useEffect(cb, []);
  },
}));
jest.mock("expo-haptics", () => ({
  selectionAsync: jest.fn(async () => {}),
  notificationAsync: jest.fn(async () => {}),
  NotificationFeedbackType: { Success: "success", Error: "error", Warning: "warning" },
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = require("react-native");
  return { SafeAreaView: View, SafeAreaProvider: View };
});
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("../../lib/feedback", () => ({ hapticImpact: jest.fn(), hapticSuccess: jest.fn(), hapticError: jest.fn() }));
jest.mock("../../lib/analytics", () => ({ trackEvent: jest.fn(async () => {}) }));
jest.mock("../../lib/sentry", () => ({ captureException: jest.fn() }));
jest.mock("../../lib/voice-journal", () => ({
  getEntries: async () => [], preparePath: async () => "file:///sample.m4a",
  markRecordingActive: jest.fn(), markRecordingInactive: jest.fn(), saveEntry: jest.fn(),
}));
const mockPrepare = jest.fn(async () => {});
const mockStart = jest.fn(async () => {});
const mockStop = jest.fn(async () => {});
jest.mock("expo-av", () => ({
  Audio: {
    getPermissionsAsync: async () => ({ granted: true }),
    setAudioModeAsync: jest.fn(async () => {}),
    RecordingOptionsPresets: { HIGH_QUALITY: {} },
    Recording: class {
      prepareToRecordAsync = mockPrepare;
      startAsync = mockStart;
      stopAndUnloadAsync = mockStop;
      getStatusAsync = async () => ({ isDoneRecording: true, durationMillis: 2500 });
      getURI = () => "file:///sample.m4a";
    },
  },
}));
import Screen from "../../app/voice-journal";
import { saveEntry } from "../../lib/voice-journal";
import { t } from "../../lib/i18n";
import { byLabel, render, flush } from "../../test-utils/rtr";
import { Audio } from "expo-av";

beforeEach(() => { jest.clearAllMocks(); });

test("double taps start and save only one journal entry", async () => {
  const r = await render(<Screen />);
  await flush();
  for (const label of ["voice_journal.new", "voice_journal.stop"] as const) {
    const tap = byLabel(r, t(label))[0].props.onPress;
    await act(async () => { await Promise.all([tap(), tap()]); });
  }
  expect(mockStart).toHaveBeenCalledTimes(1);
  expect(mockStop).toHaveBeenCalledTimes(1);
  expect(saveEntry).toHaveBeenCalledTimes(1);
  await act(async () => r.unmount());
});

test("leaving while preparing cannot activate the microphone", async () => {
  let resume!: () => void;
  mockPrepare.mockImplementationOnce(() => new Promise<void>(resolve => { resume = resolve; }));
  const r = await render(<Screen />);
  await flush();
  const tap = byLabel(r, t("voice_journal.new"))[0].props.onPress;
  let pending!: Promise<void>;
  await act(async () => { pending = tap(); });
  await act(async () => r.unmount());
  resume();
  await pending;
  expect(mockStart).not.toHaveBeenCalled();
  expect(mockStop).toHaveBeenCalledTimes(1);
  expect(Audio.setAudioModeAsync).toHaveBeenLastCalledWith(expect.objectContaining({ allowsRecordingIOS: false }));
});
test("leaving an active recording releases the microphone without saving", async () => {
  const r = await render(<Screen />);
  await flush();
  await act(async () => { await byLabel(r, t("voice_journal.new"))[0].props.onPress(); });
  await act(async () => r.unmount());
  await flush();
  expect(mockStop).toHaveBeenCalledTimes(1);
  expect(saveEntry).not.toHaveBeenCalled();
  expect(Audio.setAudioModeAsync).toHaveBeenLastCalledWith(expect.objectContaining({ allowsRecordingIOS: false }));
});

test("three Settings round trips refresh the warning without recording", async () => {
  const remove = jest.fn();
  const listener = jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove });
  let granted = false;
  const read = jest.spyOn(Audio, "getPermissionsAsync").mockImplementation(async () => ({
    granted, canAskAgain: granted, status: granted ? "granted" : "denied", expires: "never",
  } as Awaited<ReturnType<typeof Audio.getPermissionsAsync>>));
  try {
    const r = await render(<Screen />);
    await flush();
    const onChange = listener.mock.calls.find(([event]) => event === "change")![1];
    const settings = () => byLabel(r, t("voice_journal.open_settings"));
    for (let cycle = 0; cycle < 3; cycle++) {
      expect(settings().length).toBeGreaterThan(0);
      granted = true;
      await act(async () => { onChange("active"); });
      expect(settings()).toHaveLength(0);
      granted = false;
      await act(async () => { onChange("active"); });
    }
    expect(mockStart).not.toHaveBeenCalled();
    await act(async () => r.unmount());
    expect(remove).toHaveBeenCalled();
  } finally {
    listener.mockRestore();
    read.mockRestore();
  }
});
