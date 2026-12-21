import { Alert, AppState, Linking } from "react-native";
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
const mockStatus = jest.fn(async () => ({ isDoneRecording: true, durationMillis: 2500 }));
const mockStop = jest.fn(async () => {});
jest.mock("expo-av", () => ({
  Audio: {
    getPermissionsAsync: async () => ({ granted: true }),
    requestPermissionsAsync: jest.fn(async () => ({
      granted: true, canAskAgain: true, status: "granted", expires: "never",
    })),
    setAudioModeAsync: jest.fn(async () => {}),
    RecordingOptionsPresets: { HIGH_QUALITY: {} },
    Recording: class {
      prepareToRecordAsync = mockPrepare;
      startAsync = mockStart;
      stopAndUnloadAsync = mockStop;
      getStatusAsync = mockStatus;
      getURI = () => "file:///sample.m4a";
    },
  },
}));
import Screen from "../../app/voice-journal";
import { saveEntry } from "../../lib/voice-journal";
import { t } from "../../lib/i18n";
import { byLabel, render, flush, press, hasText } from "../../test-utils/rtr";
import { Audio } from "expo-av";

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove: jest.fn() });
});
afterEach(() => { jest.restoreAllMocks(); });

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
    expect(listener.mock.calls.filter(([event]) => event === "change")).toHaveLength(1);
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

test("a denied permission reports when Settings cannot open", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const openSettings = jest.spyOn(Linking, "openSettings").mockRejectedValueOnce(new Error("unavailable"));
  jest.spyOn(Audio, "getPermissionsAsync").mockResolvedValue({
    granted: false, canAskAgain: false, status: "denied", expires: "never",
  } as Awaited<ReturnType<typeof Audio.getPermissionsAsync>>);
  jest.mocked(Audio.requestPermissionsAsync).mockResolvedValueOnce({
    granted: false, canAskAgain: false, status: "denied", expires: "never",
  } as Awaited<ReturnType<typeof Audio.requestPermissionsAsync>>);
  const r = await render(<Screen />);
  await flush();
  await press(r, t("voice_journal.new"));
  const buttons = alert.mock.calls[0]?.[2];
  await act(async () => { buttons?.[1]?.onPress?.(); await Promise.resolve(); });
  expect(openSettings).toHaveBeenCalledTimes(1);
  expect(alert).toHaveBeenLastCalledWith(t("voice_journal.permission_warning"));
  await act(async () => r.unmount());
});

test("the timer stops and saves once at two minutes", async () => {
  jest.useFakeTimers();
  try {
    const r = await render(<Screen />);
    mockStatus.mockResolvedValueOnce({ isDoneRecording: true, durationMillis: 120000 });
    await press(r, t("voice_journal.new"));
    await act(async () => { jest.advanceTimersByTime(119999); });
    expect(hasText(r, "1:59")).toBe(true);
    expect(mockStop).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(saveEntry).toHaveBeenCalledWith({ uri: "file:///sample.m4a", durationMs: 120000 });
    await act(async () => { jest.advanceTimersByTime(2000); });
    expect(saveEntry).toHaveBeenCalledTimes(1);
    await act(async () => r.unmount());
  } finally {
    jest.useRealTimers();
  }
});

function changeAppState(state: "active" | "inactive" | "background") {
  for (const [event, notify] of jest.mocked(AppState.addEventListener).mock.calls) {
    if (event === "change") notify(state);
  }
}

test("an interruption saves the current clip once and never restarts the mic", async () => {
  const r = await render(<Screen />);
  await press(r, t("voice_journal.new"));
  await act(async () => { changeAppState("inactive"); changeAppState("background"); });
  await act(async () => { changeAppState("active"); });
  expect(saveEntry).toHaveBeenCalledTimes(1);
  expect(mockStop).toHaveBeenCalledTimes(1);
  expect(mockStart).toHaveBeenCalledTimes(1);
  expect(Audio.setAudioModeAsync).toHaveBeenLastCalledWith(expect.objectContaining({ allowsRecordingIOS: false }));
  await act(async () => r.unmount());
});

test("backgrounding during preparation cancels even when returning before it resolves", async () => {
  let resume!: () => void;
  mockPrepare.mockImplementationOnce(() => new Promise<void>(resolve => { resume = resolve; }));
  const r = await render(<Screen />);
  let pending!: Promise<void>;
  await act(async () => { pending = byLabel(r, t("voice_journal.new"))[0].props.onPress(); });
  await act(async () => { changeAppState("background"); changeAppState("active"); });
  await act(async () => { resume(); await pending; });
  expect(mockStart).not.toHaveBeenCalled();
  expect(mockStop).toHaveBeenCalledTimes(1);
  expect(saveEntry).not.toHaveBeenCalled();
  await act(async () => r.unmount());
});

test("a short clip gives feedback and a retry at 1500ms saves", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  try {
    const r = await render(<Screen />);
    for (const durationMillis of [1499, 1500]) {
      mockStatus.mockResolvedValueOnce({ isDoneRecording: true, durationMillis });
      await press(r, t("voice_journal.new"));
      await press(r, t("voice_journal.stop"));
      if (durationMillis < 1500) {
        expect(saveEntry).not.toHaveBeenCalled();
        expect(alert).toHaveBeenCalledWith(t("voice_journal.short_title"), t("voice_journal.short_body"));
      }
    }
    expect(saveEntry).toHaveBeenCalledTimes(1);
    await act(async () => r.unmount());
  } finally {
    alert.mockRestore();
  }
});
