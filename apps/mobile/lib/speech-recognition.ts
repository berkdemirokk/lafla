// Lafla — Speech recognition wrapper (expo-speech-recognition).
//
// Wraps the native iOS Speech framework (iOS 17+) for pronunciation
// exercises. The dep is loaded via require() in a try/catch so the
// bundle still builds in environments where expo-speech-recognition is
// not yet installed — callers get a graceful "not available" path
// instead of a hard crash.
//
// 2026-05-26 (P0 audio session fix) — lib/tts.ts ilk speak() çağrısında
// AVAudioSessionCategoryPlayback ayarlıyor (allowsRecordingIOS: false)
// ve idempotent flag ile bir daha değiştirmiyor. Sonuç: TTS çalan bir
// sahnede kullanıcı "Konuş" basınca STT mikrofonu açmaya çalışıyor ama
// session record'a izin vermiyor → transcript boş, "Dinliyor..." donuk.
// Tüm 4 voice egzersizinde (PronouncePhrase, RoleplayChat STT,
// SpeechShadowing, ListenAndTranscribe) ortak semptom buydu.
// Fix: startListening'in başında session'ı playAndRecord'a (allowsRecording:
// true) çevir; stopListening'de geri playback-only'ye al — TTS yeniden
// çalabilsin. iOS bu iki state arası hızlı geçişi tolere eder.
//
// All public methods are async to keep the API uniform across the
// available / unavailable branches.

import { Audio } from "expo-av";
import { captureException } from "./sentry";
import { stop as stopTts } from "./tts";

type SpeechResultEvent = {
  results?: Array<{ transcript?: string }>;
  isFinal?: boolean;
};

type SpeechErrorEvent = {
  error?: string;
  message?: string;
};

type ExpoSpeechRecognitionModule = {
  requestPermissionsAsync?: () => Promise<{ granted: boolean }>;
  getPermissionsAsync?: () => Promise<{ granted: boolean }>;
  isRecognitionAvailable?: () => boolean;
  start: (opts: {
    lang: string;
    interimResults?: boolean;
    continuous?: boolean;
    maxAlternatives?: number;
    requiresOnDeviceRecognition?: boolean;
    addsPunctuation?: boolean;
    contextualStrings?: string[];
    iosCategory?: {
      category: string;
      categoryOptions: string[];
      mode?: string;
    };
  }) => void;
  stop: () => void;
  abort?: () => void;
  addListener: (
    event: "result" | "error" | "end",
    handler: (e: SpeechResultEvent | SpeechErrorEvent) => void,
  ) => { remove: () => void };
};

// Lazily resolve the native module. Wrapped in try/catch so that:
//   - missing peer dep doesn't blow up Metro bundler
//   - Expo Go (no native module) degrades cleanly
function loadModule(): ExpoSpeechRecognitionModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require("expo-speech-recognition");
    // The package exposes the API under ExpoSpeechRecognitionModule.
    return (
      (mod?.ExpoSpeechRecognitionModule as ExpoSpeechRecognitionModule) ??
      (mod?.default as ExpoSpeechRecognitionModule) ??
      (mod as ExpoSpeechRecognitionModule) ??
      null
    );
  } catch {
    return null;
  }
}

type Listener = { remove: () => void };
let activeListeners: Listener[] = [];
let activeTimeout: ReturnType<typeof setTimeout> | null = null;
let isListening = false;
let restorePlaybackAfterEnd = false;
// One owner across asynchronous permission/audio negotiation and native events.
// A stale screen or outstanding permission request must never stop the session
// opened by the next exercise.
let nextSessionId = 0;
let activeSessionId: number | null = null;
let detachAbort: (() => void) | null = null;

// 2026-05-26 (P0 audio session fix) — iOS audio session category geçişleri.
// TTS playback-only, STT playAndRecord. İki sabit config'i tek yerde tutuyoruz
// ki driver tarafında drift olmasın. interruption + Android flag'ları tts.ts'in
// ensureAudioModeForTts() bloğuyla birebir aynı — yalnız allowsRecordingIOS
// farklı, çünkü tek değişen oydu.
async function setAudioSessionForRecording(): Promise<boolean> {
  try {
    await Audio.setAudioModeAsync({
      playsInSilentModeIOS: true,
      allowsRecordingIOS: true,
      staysActiveInBackground: false,
      interruptionModeIOS: 1, // DoNotMix
      interruptionModeAndroid: 1,
      shouldDuckAndroid: true,
      playThroughEarpieceAndroid: false,
    });
    return true;
  } catch (err) {
    captureException(err, {
      module: "speech-recognition",
      stage: "setAudioSessionForRecording",
    });
    return false;
  }
}

async function setAudioSessionForPlayback(): Promise<void> {
  try {
    await Audio.setAudioModeAsync({
      playsInSilentModeIOS: true,
      allowsRecordingIOS: false,
      staysActiveInBackground: false,
      interruptionModeIOS: 1,
      interruptionModeAndroid: 1,
      shouldDuckAndroid: true,
      playThroughEarpieceAndroid: false,
    });
  } catch (err) {
    captureException(err, {
      module: "speech-recognition",
      stage: "setAudioSessionForPlayback",
    });
  }
}

function clearActive() {
  detachAbort?.();
  detachAbort = null;
  activeSessionId = null;
  for (const l of activeListeners) {
    try {
      l.remove();
    } catch {
      // ignore
    }
  }
  activeListeners = [];
  if (activeTimeout) {
    clearTimeout(activeTimeout);
    activeTimeout = null;
  }
  isListening = false;
}

function finishListening(): void {
  const shouldRestore = restorePlaybackAfterEnd;
  restorePlaybackAfterEnd = false;
  clearActive();
  if (shouldRestore) {
    void setAudioSessionForPlayback();
  }
}

export async function isAvailable(): Promise<boolean> {
  // 2026-05-21 — daha lenient. Önceden isRecognitionAvailable() false
  // dönerse direkt false dönüyorduk; ama iOS'ta bu fonksiyon izin VERİLMEDEN
  // önce false dönebiliyor → kullanıcı voice butonunu hiç göremezdi.
  //
  // Yeni: native modül yüklendiyse TRUE dön. Gerçek izin kontrolü
  // startListening içinde permission flow'unda yapılır; reddedilirse
  // onError tetiklenir, kullanıcı text mode'a düşer. Bu yol hem Expo
  // Go'da (require fails → false) hem prod'da (modül yükü → true) sağlam.
  return loadModule() !== null;
}

// 2026-05-26 — Permission status detail (canAskAgain) için extended interface.
// "Don't Allow" basan kullanıcı bir daha dialog göremez — UI'da Settings'e
// CTA göstermek için ayrım gerekli.
export type PermissionStatus = {
  granted: boolean;
  canAskAgain: boolean;
};

export async function getPermissionStatus(): Promise<PermissionStatus> {
  const mod = loadModule();
  if (!mod || typeof mod.getPermissionsAsync !== "function") {
    return { granted: false, canAskAgain: Boolean(mod) };
  }
  try {
    const res = (await mod.getPermissionsAsync()) as {
      granted?: boolean;
      canAskAgain?: boolean;
    };
    return {
      granted: Boolean(res?.granted),
      canAskAgain: res?.canAskAgain !== false,
    };
  } catch {
    return { granted: false, canAskAgain: false };
  }
}

export async function requestPermission(): Promise<boolean> {
  const status = await requestPermissionStatus();
  return status.granted;
}

export async function requestPermissionStatus(): Promise<PermissionStatus> {
  const mod = loadModule();
  if (!mod) return { granted: false, canAskAgain: false };
  try {
    if (typeof mod.requestPermissionsAsync === "function") {
      const res = (await mod.requestPermissionsAsync()) as {
        granted?: boolean;
        canAskAgain?: boolean;
      };
      return {
        granted: Boolean(res?.granted),
        canAskAgain: res?.canAskAgain !== false, // undefined → true (safe default)
      };
    }
    if (typeof mod.getPermissionsAsync === "function") {
      const res = (await mod.getPermissionsAsync()) as {
        granted?: boolean;
        canAskAgain?: boolean;
      };
      return {
        granted: Boolean(res?.granted),
        canAskAgain: res?.canAskAgain !== false,
      };
    }
    return { granted: false, canAskAgain: false };
  } catch {
    return { granted: false, canAskAgain: false };
  }
}

export interface StartListeningOpts {
  lang: "en-US";
  onResult: (text: string, isFinal: boolean) => void;
  onError: (e: Error) => void;
  /** Auto-stop after this many ms. Defaults to 8000. */
  timeoutMs?: number;
  /** Optional phrase hints to bias recognition toward the expected answer. */
  contextualStrings?: string[];
  /**
   * Optional AbortSignal. When fired we tear down listeners and stop the
   * native recogniser. Callers from useEffect cleanup paths should pass one
   * so a previous listen window can't deliver callbacks to a stale closure
   * after the component unmounts.
   */
  signal?: AbortSignal;
}

export async function startListening(opts: StartListeningOpts): Promise<void> {
  const mod = loadModule();
  if (!mod) {
    opts.onError(new Error("speech recognition not available"));
    return;
  }
  if (opts.signal?.aborted) return;

  if (activeSessionId !== null) {
    const wasListening = isListening;
    // Remove callbacks first: a synchronous stop/end for the previous screen
    // is cancellation, not a result to submit into that old exercise.
    finishListening();
    if (wasListening) {
      try { mod.stop(); } catch { /* native may have already stopped */ }
    }
  }

  const sessionId = ++nextSessionId;
  activeSessionId = sessionId;
  const ownsSession = () => activeSessionId === sessionId;
  const isLive = () => ownsSession() && !opts.signal?.aborted;
  let succeeded = false;
  let lastInterim = "";
  let finalEmitted = false;

  // Cancel only the owner. Detach this listener on every terminal path,
  // including natural end, error, timeout and superseded permission request.
  const closeSession = (stopNative = false) => {
    if (!ownsSession()) return;
    const wasListening = isListening;
    finishListening();
    if (stopNative && wasListening) {
      try { mod.stop(); } catch { /* native may have already stopped */ }
    }
  };
  if (opts.signal) {
    const signal = opts.signal;
    const onAbort = () => closeSession(true);
    signal.addEventListener("abort", onAbort, { once: true });
    detachAbort = () => signal.removeEventListener("abort", onAbort);
  }

  try {
    const granted = await requestPermission();
    if (!isLive()) return;
    if (!granted) {
      opts.onError(new Error("speech recognition permission denied"));
      return;
    }

    try { stopTts(); } catch { /* best effort */ }

    // Mark restoration before the await so an abort during audio negotiation
    // also releases recording mode. New sessions negotiate their own mode.
    restorePlaybackAfterEnd = true;
    const audioSessionReady = await setAudioSessionForRecording();
    if (!isLive()) return;
    if (!audioSessionReady) {
      opts.onError(new Error("speech recognition audio session failed"));
      return;
    }

    // All terminal events close listeners before touching the component, so
    // a callback may safely navigate away or start a fresh exercise.
    const settle = (error: string, preserveInterim: boolean, stopNative = false) => {
      if (!isLive()) return;
      const recovered = preserveInterim && !finalEmitted && lastInterim.trim();
      const reportError = !finalEmitted && !recovered;
      closeSession(stopNative);
      if (recovered) opts.onResult(recovered, true);
      else if (reportError) opts.onError(new Error(error));
    };

    activeListeners.push(mod.addListener("result", (raw) => {
      if (!isLive() || finalEmitted) return;
      const e = raw as SpeechResultEvent;
      const transcript = e.results?.[0]?.transcript ?? "";
      if (!transcript.trim()) return;
      const isFinal = Boolean(e.isFinal);
      if (!isFinal) lastInterim = transcript;
      if (isFinal) finalEmitted = true;
      opts.onResult(transcript, isFinal);
    }));

    activeListeners.push(mod.addListener("error", (raw) => {
      const e = raw as SpeechErrorEvent;
      const message = e.message ?? e.error ?? "speech recognition error";
      const noSpeech = e.error === "no-speech" || message.toLowerCase().includes("no speech");
      settle(message, noSpeech);
    }));

    activeListeners.push(mod.addListener("end", () => {
      // Some native silence-detection paths provide only interim text.
      settle("no speech detected", true);
    }));

    const timeoutMs = opts.timeoutMs ?? 12000;
    activeTimeout = setTimeout(() => {
      // A timeout with recognised words is a usable utterance, not an empty
      // failure. Final-delivered-but-no-end only requires native cleanup.
      settle("speech recognition timed out", true, true);
    }, timeoutMs);

    isListening = true;
    mod.start({
      lang: opts.lang,
      interimResults: true,
      continuous: false,
      maxAlternatives: 1,
      requiresOnDeviceRecognition: false,
      addsPunctuation: false,
      contextualStrings: opts.contextualStrings,
      iosCategory: {
        category: "playAndRecord",
        categoryOptions: ["defaultToSpeaker", "allowBluetooth"],
        mode: "measurement",
      },
    });
    succeeded = true;
  } catch (err) {
    if (isLive()) {
      opts.onError(err instanceof Error ? err : new Error("speech recognition failed"));
    }
  } finally {
    if (!succeeded && ownsSession()) closeSession(isListening);
  }
}

export async function stopListening(): Promise<void> {
  const mod = loadModule();
  // Invalidate ownership even while permission/audio setup is pending.
  // Otherwise the async continuation could silently reopen the microphone.
  const wasListening = isListening;
  finishListening();
  if (mod && wasListening) {
    try { mod.stop(); } catch { /* listeners were removed above */ }
  }
}
