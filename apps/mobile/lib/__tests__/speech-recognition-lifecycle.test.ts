import { startListening, stopListening } from "../speech-recognition";

type EventName = "result" | "error" | "end";
type Listener = (event: unknown) => void;
const mockListeners = new Map<EventName, Set<Listener>>();
const mockRequestPermissions = jest.fn(async () => ({ granted: true }));
const mockStart = jest.fn();
const mockStop = jest.fn();

jest.mock("expo-av", () => ({
  Audio: { setAudioModeAsync: jest.fn(async () => {}) },
}));
jest.mock("../tts", () => ({ stop: jest.fn() }));
jest.mock("../sentry", () => ({ captureException: jest.fn() }));
jest.mock("expo-speech-recognition", () => ({
  ExpoSpeechRecognitionModule: {
    requestPermissionsAsync: mockRequestPermissions,
    start: mockStart,
    stop: mockStop,
    addListener: (name: EventName, listener: Listener) => {
      const listeners = mockListeners.get(name) ?? new Set();
      mockListeners.set(name, listeners);
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
  },
}));

function emit(name: EventName, value: unknown = {}) {
  for (const listener of [...(mockListeners.get(name) ?? [])]) {
    listener(value);
  }
}

function fixture(signal?: AbortSignal) {
  return {
    lang: "en-US" as const,
    timeoutMs: 12000,
    onResult: jest.fn(),
    onError: jest.fn(),
    signal,
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  mockRequestPermissions.mockReset().mockResolvedValue({ granted: true });
  mockStart.mockClear();
  mockStop.mockClear();
  mockListeners.clear();
});

afterEach(async () => {
  await stopListening();
  jest.useRealTimers();
});

it("retains the learner's last interim transcript when the native recognizer never sends a final", async () => {
  const attempt = fixture();
  await startListening(attempt);
  emit("result", { results: [{ transcript: "I would like some tea" }], isFinal: false });
  jest.advanceTimersByTime(12000);
  expect(attempt.onResult.mock.calls).toEqual([
    ["I would like some tea", false],
    ["I would like some tea", true],
  ]);
  expect(attempt.onError).not.toHaveBeenCalled();
  emit("end");
  expect(attempt.onResult).toHaveBeenCalledTimes(2);
});

it("does not convert a successfully delivered final transcript into a later timeout error", async () => {
  const attempt = fixture();
  await startListening(attempt);
  emit("result", { results: [{ transcript: "Thank you" }], isFinal: true });
  jest.advanceTimersByTime(12000);
  expect(attempt.onResult.mock.calls).toEqual([["Thank you", true]]);
  expect(attempt.onError).not.toHaveBeenCalled();
});

it("an old screen's abort signal cannot stop the next screen's recognizer", async () => {
  const firstController = new AbortController();
  const first = fixture(firstController.signal);
  await startListening(first);
  emit("result", { results: [{ transcript: "Hello" }], isFinal: true });
  emit("end");
  const second = fixture();
  await startListening(second);
  mockStop.mockClear();

  firstController.abort();
  emit("result", { results: [{ transcript: "Good morning" }], isFinal: true });
  expect(mockStop).not.toHaveBeenCalled();
  expect(second.onResult.mock.calls).toEqual([["Good morning", true]]);
});

it("a stopped permission request cannot later install listeners over a newer session", async () => {
  let resolveFirst!: (r: { granted: boolean }) => void;
  mockRequestPermissions.mockImplementationOnce(() => new Promise(resolve => {
    resolveFirst = resolve;
  }));
  const first = fixture();
  const pending = startListening(first);
  await Promise.resolve();
  await stopListening();
  const second = fixture();
  await startListening(second);
  resolveFirst({ granted: true });
  await pending;

  emit("result", { results: [{ transcript: "Fresh turn" }], isFinal: true });
  expect(first.onResult).not.toHaveBeenCalled();
  expect(second.onResult.mock.calls).toEqual([["Fresh turn", true]]);
  expect(mockStart).toHaveBeenCalledTimes(1);
});

it("still reports an empty recording timeout without inventing a transcript", async () => {
  const attempt = fixture();
  await startListening(attempt);
  jest.advanceTimersByTime(12000);
  expect(attempt.onResult).not.toHaveBeenCalled();
  expect(attempt.onError).toHaveBeenCalledTimes(1);
});
