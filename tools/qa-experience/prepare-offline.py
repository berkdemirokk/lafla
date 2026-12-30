"""Apply a disposable, deterministic simulator-only offline overlay.
Never run on a local user's device or production checkout. No credentials used.
"""
from pathlib import Path
import json

root = Path.cwd()
mobile = root / "apps/mobile"
assert mobile.is_dir()

def replace(path, before, after):
    f = mobile / path
    s = f.read_text()
    assert s.count(before) == 1, f"unexpected baseline: {path}"
    f.write_text(s.replace(before, after, 1))

def write(path, content):
    (mobile / path).write_text(content)

# Eliminate keys and identity rather than depending on empty env overriding
# app.config.ts's || fallback. Disable ads and purchases native autolinking.
a = json.loads((mobile / "app.json").read_text())
e = a["expo"]
for key in ("supabaseUrl", "supabaseAnonKey", "revenuecatIosKey", "sentryDsn", "posthogKey", "posthogHost", "ttsEndpoint", "ttsVoiceId"):
    e["extra"][key] = ""
for key in list(e["extra"]):
    if key.startswith("admob") or key == "eas":
        del e["extra"][key]
e.pop("owner", None)
e["scheme"] = "lafla-qa"
e["ios"]["bundleIdentifier"] = "com.lafla.qaexperience"
e["ios"]["usesAppleSignIn"] = False
e["updates"] = {"enabled": False}
e["plugins"] = [p for p in e["plugins"] if (p[0] if isinstance(p, list) else p) not in ("react-native-google-mobile-ads", "expo-apple-authentication")]
write("app.json", json.dumps(a, ensure_ascii=False, indent=2) + "\n")
write("react-native.config.js", """module.exports = {dependencies: {
 'react-native-google-mobile-ads': {platforms: {ios: null}},
 'react-native-purchases': {platforms: {ios: null}},
}};\n""")
write("lib/ads.ts", """// QA-only: never load or initialize an ad SDK.
export type RewardedResult = {ok: true; minutesGranted: number} | {ok: false; reason: string; userClosed?: boolean};
export const getBannerUnitId = () => "";
export const isAdsInitialized = () => false;
export const subscribeAdsInitialized = (_listener: () => void) => () => {};
export async function initAds(): Promise<void> {}
export async function onScenarioComplete(): Promise<void> {}
export function resetAdState(): void {}
export const isRewardedAdReady = () => false;
export async function preloadRewardedAd(_timeoutMs?: number): Promise<boolean> { return false; }
export async function showRewardedAd(): Promise<RewardedResult> { return {ok: false, reason: "QA offline"}; }
export async function showRewardedAdForPlacement(_placement: string): Promise<RewardedResult> { return showRewardedAd(); }
""")
write("components/AdBanner.tsx", "export function AdBanner() { return null; }\n")
replace("lib/iap.ts", 'const mod = require("react-native-purchases");', 'const mod = null; // QA-only: SDK never loaded')
# TS may infer null (optional property read on never) so remove SDK loader branch explicitly.
replace("lib/iap.ts", 'const mod = null; // QA-only: SDK never loaded\n    _purchases = mod?.default ?? mod;', '_purchases = null; // QA-only: SDK never loaded')
replace("lib/supabase.ts", 'const FALLBACK_SUPABASE_URL = "https://lafla-offline.supabase.co";', 'const FALLBACK_SUPABASE_URL = "https://127.0.0.1:9";')
replace("lib/supabase.ts", "  {\n    auth: {", '  {\n    global: { fetch: async () => { throw new Error("QA offline"); } },\n    auth: {')
# No remote push, no App Store review, no ATT prompt in the tour.
# These two functions are the last declarations in their exact baseline files.
for path, signature, stub in [
    ("lib/notifications.ts", "export async function registerPushToken(): Promise<void> {", "export async function registerPushToken(): Promise<void> {}"),
    ("lib/review-prompt.ts", "export async function maybeRequestReview(successRatio: number): Promise<boolean> {", "export async function maybeRequestReview(_successRatio: number): Promise<boolean> { return false; }"),
]:
    old = (mobile / path).read_text()
    assert old.count(signature) == 1 and old.rstrip().endswith("}")
    write(path, old.split(signature, 1)[0] + stub + "\n")
write("lib/att.ts", """export type AttStatus = "granted" | "denied" | "restricted" | "not-determined";
export async function hasRequestedAtt(): Promise<boolean> { return true; }
export async function getAttStatus(): Promise<AttStatus> { return "denied"; }
export async function requestAtt(): Promise<AttStatus> { return "denied"; }
export async function requestAttOnce(): Promise<AttStatus | null> { return null; }
""")
# Local bundled art only for any native Image component.
replace("lib/scene-cover-source.ts", "source: { uri: getSceneVisualImage(scene) },", 'source: getLocalFallbackCover(theme, scene.mode) ?? modeCover("daily"),')
# Additional JS networking boundary: no HTTP/WebSocket activity. Native App SDK
# traffic is disabled separately by missing keys and ads/purchases pods check.
write("lib/qa-offline-network.ts", """// QA-only: fail closed before the root application initializes.
globalThis.fetch = async () => { throw new Error("QA offline network disabled"); };
globalThis.XMLHttpRequest.prototype.open = function () { throw new Error("QA offline network disabled"); };
const OfflineWebSocket = function () { throw new Error("QA offline network disabled"); };
globalThis.WebSocket = OfflineWebSocket as unknown as typeof globalThis.WebSocket;
""")
replace("app/_layout.tsx", 'import { useEffect, useState } from "react";', 'import "../lib/qa-offline-network";\nimport { useEffect, useState } from "react";')
# Bypass startup onboarding with local-only fixture; actual Today and scenario
# routes render their own unchanged product code.
write("app/index.tsx", """import { useEffect, useState } from "react";
import { useRouter } from "expo-router";
import { Text, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { localDayKey } from "../lib/day-key";
import { setLocale } from "../lib/i18n";
import { setCefrLevel } from "../lib/cefr-level";
import { setInterests, setOnboarded } from "../lib/onboarding-state";
import { markHomeTutorialSeen } from "../lib/tutorial-state";

export default function QAFixtureEntry() {
  const router = useRouter();
  const [error, setError] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await setLocale("tr");
      await setCefrLevel("B1");
      await setInterests(["daily", "work"]);
      await setOnboarded(true);
      await markHomeTutorialSeen();
      await AsyncStorage.multiSet([
        ["lafla.dailyPlan", JSON.stringify({version:3, date:localDayKey(), lessonIds:["order.restaurant.2.3","order.cafe.1.1","order.cafe.1.2"]})],
        ["lafla.notifyOptIn.offered.v1", "true"],
        ["lafla.notify.enabled", "false"],
        ["lafla.intro.match.completed", "true"],
      ]);
      if (!cancelled) router.replace("/today" as never);
    })().catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [router]);
  return <View><Text>{error ? "QA fixture failed" : "QA synthetic local fixture"}</Text></View>;
}
""")

# Only simulate the entitlement and audio boundaries. Keep roleplay, evaluation,
# quota, navigation and AsyncStorage persistence in the product.
replace("lib/speech-recognition.ts", "  return loadModule() !== null;", "  return true;")
for path, signature, body in [
    ("lib/speech-recognition.ts", "export async function startListening(opts: StartListeningOpts): Promise<void> {", 'opts.onError(new Error("speech recognition permission denied"));'),
    ("lib/iap.ts", "export async function getSubscriptionStatus(): Promise<PremiumStatus> {", 'return "inactive";'),
    ("lib/tts.ts", "export async function speak(text: string, opts?: SpeakOpts): Promise<boolean> {", "return false;"),
]:
    before = (mobile / path).read_text()
    assert before.count(signature) == 1
    start = before.index(signature) + len(signature)
    end = before.index("\n}", start)
    write(path, before[:start] + "\n  " + body + before[end:])
print("QA offline guest, free tier, speech permission denial simulated, no TTS.")
