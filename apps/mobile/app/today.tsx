// Lafla — Bugün. Put the next conversation and its goal before secondary tools.
import { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect, useRouter } from "expo-router";
import { pushRoute, replaceRoute } from "../lib/routes";
import { Image } from "expo-image";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { ThemedStatusBar } from "../components/ThemedStatusBar";
import { SafeAreaView } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Animated, {
  Easing,
  FadeInDown,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";

import {
  getLocalProfile,
  type LocalProfile,
} from "../lib/local-progress";
import {
  getCefrLevel,
  checkErosionForUi,
  type CefrLevel,
} from "../lib/cefr-level";
import { getStreakRescueBannerState } from "../lib/streak-rescue";
import {
  getDueCount as getVocabDueCount,
  getDueMinutes as getVocabDueMinutes,
} from "../lib/srs-vocab";
import { getOrCreateDailyPlan, getPlanSummary } from "../lib/daily-plan";
import { getTodayEntry } from "../lib/daily-diary";
import {
  hasSeenHomeTutorial,
  markHomeTutorialSeen,
} from "../lib/tutorial-state";
import { TutorialOverlay } from "../components/TutorialOverlay";
import { LearningProgress } from "../components/LearningProgress";
import { DailyWordsCard } from "../components/DailyWordsCard";
import { AdBanner } from "../components/AdBanner";
import { StreakRescueButton } from "../components/StreakRescueButton";
import { getSceneCoverSpec } from "../lib/scene-cover-source";
import { Icon } from "../components/Icon";
import { tokens } from "../theme";
import { TabBar } from "../components/TabBar";
import { type Scene } from "../data/scenes";
import { SCENE_COUNT_DISPLAY } from "../lib/scene-counts";
import { getSceneDisplayMinutes } from "../lib/scene-duration";
import { recordActive } from "../lib/notifications";
import { getTodayNotifyOptInRoute } from "../lib/notify-opt-in";
import { getRemainingToday } from "../lib/free-tier";
import { isPremium } from "../lib/iap";
import {
  isRewardedPremiumActive,
  getRewardedExpiresAt,
} from "../lib/rewarded";
import { showRewardedAd } from "../lib/ads";
import { getMistakeDNA } from "../lib/mistake-dna";
import { useTranslation, type UseTranslation } from "../lib/i18n";
import { useReduceMotionPreference } from "../lib/use-reduce-motion-preference";
import { getActiveDaysLast7 } from "../lib/metrics";

const K_DISPLAY_NAME = "lafla.displayName";

function compactSceneTitle(scene: Scene | null, fallback: string): string {
  return scene?.title.replace(/\n/g, " ") ?? fallback;
}

function greetingFor(hour: number, t: UseTranslation["t"]): string {
  if (hour >= 6 && hour < 12) return t("today.greeting.morning");
  if (hour >= 12 && hour < 18) return t("today.greeting.day");
  if (hour >= 18 && hour < 22) return t("today.greeting.evening");
  return t("today.greeting.night");
}

// 2026-05-24 — Rewarded grant bitiş zamanına kalan süreyi kısa-format döner.
// "23 sa 47 dk" / "5 sa" / "12 dk" / "2 dk altı" gibi human-readable.
function formatTimeUntil(target: Date, locale: "tr" | "en"): string {
  const diffMs = target.getTime() - Date.now();
  const minute = locale === "tr" ? "dk" : "min";
  const hour = locale === "tr" ? "sa" : "hr";
  if (diffMs <= 0) return `0 ${minute}`;
  const totalMin = Math.floor(diffMs / 60000);
  if (totalMin < 2) return locale === "tr" ? "2 dk altı" : "under 2 min";
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours === 0) return `${mins} ${minute}`;
  if (mins === 0) return `${hours} ${hour}`;
  return `${hours} ${hour} ${mins} ${minute}`;
}

function sanitizeName(raw: string | null | undefined): string {
  if (!raw) return "";
  // 2026-05-25 — Regex artık kontrol karakterleri striplediyor (\x00-\x1F\x7F),
  // önceki versiyon `/[ -]/g` printable SPACE-DASH'i siliyordu → "Berk Demir-Ok"
  // → "BerkDemirOk". Fix scenario/[id].tsx'tedüzeltilmişti; today + profile'a
  // taşındı.
  // eslint-disable-next-line no-control-regex
  const cleaned = raw.replace(/[\x00-\x1F\x7F]/g, "").replace(/\s+/g, " ").trim();
  if (cleaned.length <= 30) return cleaned;
  return cleaned.slice(0, 28) + "…";
}

interface TodayState {
  profile: LocalProfile | null;
  hydrated: boolean;
  cefrLevel: CefrLevel | null;
  displayName: string;
  hour: number;
  // Banners (priority queue ile gösterilir)
  streakAtRisk: boolean;
  streakMissedYesterday: boolean;
  erosionDecay: number;
  erosionDaysIdle: number;
  erosionDroppedLevel: CefrLevel | null;
  vocabDue: number;
  vocabDueMin: number;
  // Plan
  planTotal: number;
  planCompleted: number;
  planEstimatedMin: number;
  planIsComplete: boolean;
  planRemainingScenes: Scene[];
  planFirstScene: Scene | null;
  weeklyActiveDays: number;
  mistakeFocus: { label: string; recentCount: number } | null;
  // 2026-05-23 — Daily diary nudge state. Bugün entry yoksa Today'de
  // subtle bir banner gösterilir. Banner agresif değil — kullanıcı
  // istediği zaman atlar.
  diaryWrittenToday: boolean;
  // 2026-05-24 — Rewarded ad state.
  // isPremiumActive: RC veya rewarded grant. true → ad CTA gizli.
  // rewardedActive + rewardedExpiresAt: aktif rewarded varsa "Bugün Pro açık"
  // satırı + bitiş zamanı göster. Yoksa CTA "Reklamı izle, bugün için Pro aç".
  remainingFree: number | null;
  isPremiumActive: boolean;
  rewardedActive: boolean;
  rewardedExpiresAt: Date | null;
}

const EMPTY: TodayState = {
  profile: null,
  hydrated: false,
  cefrLevel: null,
  displayName: "",
  hour: new Date().getHours(),
  streakAtRisk: false,
  streakMissedYesterday: false,
  erosionDecay: 0,
  erosionDaysIdle: 0,
  erosionDroppedLevel: null,
  vocabDue: 0,
  vocabDueMin: 0,
  planTotal: 0,
  planCompleted: 0,
  planEstimatedMin: 0,
  planIsComplete: false,
  planRemainingScenes: [],
  planFirstScene: null,
  weeklyActiveDays: 0,
  mistakeFocus: null,
  diaryWrittenToday: false,
  remainingFree: null,
  isPremiumActive: false,
  rewardedActive: false,
  rewardedExpiresAt: null,
};

export default function Today() {
  const router = useRouter();
  const { t, locale } = useTranslation();
  const reduceMotion = useReduceMotionPreference();
  const [state, setState] = useState<TodayState>(EMPTY);
  const [showTutorial, setShowTutorial] = useState(false);
  const [planLoadFailed, setPlanLoadFailed] = useState(false);
  const [planLoading, setPlanLoading] = useState(true);
  const loadInFlight = useRef(false);
  const { width, fontScale } = useWindowDimensions();
  const stackActions = width < 350 || fontScale >= 1.25;

  // One-time notification opt-in for onboarded users never offered (1.0.5
  // updaters, early intro quitters). Guarded once-per-session in the helper.
  useEffect(() => {
    void getTodayNotifyOptInRoute().then((route) => {
      // replace, not push: the opt-in screen ends with replace("/today"),
      // so pushing would leave two Today screens on the stack.
      if (route) replaceRoute(router, route);
    }).catch(() => {});
  }, [router]);

  const streakPulse = useSharedValue(0);
  const streakFlip = useSharedValue(0);

  // Streak chip — Apple Activity ring achievement tarzı subtle pop.
  // 2026-05-23 ilk versiyon 360° rotateY ile flip ediyordu — kullanıcı
  // "çıkartma gibi durmasın" dedi, çocuksu/Duolingo XP rozeti hissi
  // veriyordu. Şimdi: spring pop scale (0.85 → 1) + heartbeat pulse.
  // Tactile, premium, oyun değil.
  const streakStyle = useAnimatedStyle(() => ({
    transform: [
      // streakFlip 0 → 1 boyunca scale 0.85 → 1 (spring pop)
      // Sonra heartbeat pulse normal çalışır.
      // 2026-05-24 — pulse intensity 0.08 → 0.04 (daha subtle, "atan kalp"
      // değil "sakin nabız" hissi).
      { scale: (0.85 + streakFlip.value * 0.15) * (1 + streakPulse.value * 0.04) },
    ],
    opacity: 0.4 + streakFlip.value * 0.6, // hafif fade-in
  }));
  // NOTE: streak flip useEffect is declared LATER (after `streak` const)
  // — see ~line 290 below. JS hoisting doesn't help here because `streak`
  // is a `const` derived from `state`, not a function.

  const load = useCallback(async () => {
    if (loadInFlight.current) return;
    loadInFlight.current = true;
    setPlanLoading(true);
    setPlanLoadFailed(false);
    try {
      const [profile, cefrLevel, nameRaw, weeklyActiveDays] =
        await Promise.all([
          getLocalProfile(),
          getCefrLevel(),
          AsyncStorage.getItem(K_DISPLAY_NAME).catch(() => null),
          getActiveDaysLast7().catch(() => 0),
        ]);
      // Local-day streak risk (see lib/streak-rescue.ts): "due_today" or
      // "missed_yesterday" — the latter only while a shield can still save it.
      const streakRisk = await getStreakRescueBannerState(profile).catch(
        () => "none" as const,
      );
      const streakAtRisk = streakRisk !== "none";
      const streakMissedYesterday = streakRisk === "missed_yesterday";
      const erosion = await checkErosionForUi().catch(() => ({
        decayAmount: 0,
        daysIdle: 0,
        newLevel: null as CefrLevel | null,
      }));
      const [vocabDue, vocabDueMin] = await Promise.all([
        getVocabDueCount().catch(() => 0),
        getVocabDueMinutes().catch(() => 0),
      ]);
      const [planResult] = await Promise.allSettled([getOrCreateDailyPlan()]);
      const [summaryResult] = await Promise.allSettled([getPlanSummary()]);
      const planFailed = planResult.status === "rejected" || summaryResult.status === "rejected";
      setPlanLoadFailed(planFailed);
      const planScenes = planResult.status === "fulfilled" ? planResult.value : [];
      const planSummary = summaryResult.status === "fulfilled" ? summaryResult.value : {
        total: 0,
        completed: 0,
        completedLessonIds: [],
        estimatedMin: 0,
        isComplete: false,
      };
      const planCompletedIds = new Set(planSummary.completedLessonIds);
      const planRemainingScenes = planScenes.filter(
        (scene) => !planCompletedIds.has(scene.lessonId),
      );
      const planFirstScene =
        planRemainingScenes[0] ??
        planScenes[0] ??
        null;
      const tutorialSeen = await hasSeenHomeTutorial().catch(() => true);
      // Diary today entry — defansif, hata olsa bile Today crash etmesin.
      const diaryToday = await getTodayEntry().catch(() => null);
      const mistakeDna = await getMistakeDNA(21).catch(() => null);
      // 2026-05-24 — Rewarded ad / premium status.
      const [isPremiumActive, rewardedActive, rewardedExpiresAt, remaining] =
        await Promise.all([
          isPremium().catch(() => false),
          isRewardedPremiumActive().catch(() => false),
          getRewardedExpiresAt().catch(() => null),
          getRemainingToday().catch(() => Infinity),
        ]);

      setState({
        profile,
        hydrated: true,
        cefrLevel,
        displayName: sanitizeName(nameRaw),
        hour: new Date().getHours(),
        streakAtRisk,
        streakMissedYesterday,
        erosionDecay: erosion.decayAmount,
        erosionDaysIdle: Math.floor(erosion.daysIdle),
        erosionDroppedLevel: erosion.newLevel,
        vocabDue,
        vocabDueMin,
        planTotal: planSummary.total,
        planCompleted: planSummary.completed,
        planEstimatedMin: planSummary.estimatedMin,
        planIsComplete: planSummary.isComplete,
        planRemainingScenes,
        planFirstScene,
        weeklyActiveDays,
        mistakeFocus: mistakeDna
          ? {
              label: mistakeDna.dominantLabelTr,
              recentCount: mistakeDna.items[0]?.recentCount ?? 0,
            }
          : null,
        diaryWrittenToday: diaryToday !== null,
        remainingFree: !isPremiumActive && !rewardedActive && Number.isFinite(remaining) ? remaining : null,
        isPremiumActive,
        rewardedActive,
        rewardedExpiresAt,
      });
      setShowTutorial(!tutorialSeen && !planFailed);
    } catch {
      // The first profile/level storage reads can reject before planResult
      // exists. Keep the rest of Today usable and offer an explicit retry.
      setPlanLoadFailed(true);
    } finally {
      loadInFlight.current = false;
      setPlanLoading(false);
    }
  }, []);

  // 2026-05-24 — Rewarded ad handler. CTA tap → showRewardedAd → reward
  // callback'inde grant + Today reload. Failure path sessizce log'lanır.
  const [rewardedLoading, setRewardedLoading] = useState(false);
  const handleWatchRewardedAd = useCallback(async () => {
    if (rewardedLoading) return;
    setRewardedLoading(true);
    try {
      const result = await showRewardedAd();
      if (result.ok) {
        // Reload Today — banner gizlenir, "Bugün Pro açık" satırı görünür.
        await load();
      }
      // Failure path: result.userClosed → kullanıcı X bastı, sessizce kapat.
      // result.reason → diğer fail; bilinçli olarak Alert göstermiyoruz çünkü
      // network fail / no fill / AdMob limit gibi durumlar kullanıcının suçu
      // değil ve onları rahatsız etmemeli. Analytics zaten log'ladı.
    } finally {
      setRewardedLoading(false);
    }
  }, [load, rewardedLoading]);

  useFocusEffect(
    useCallback(() => {
      void load();
      // 2026-05-24 — Today focus = "kullanıcı aktif" sinyali. notifications.ts
      // dropoff zincirini (6h / 24h / 3d / 7d) yeniden zamanla. recordActive
      // permission yoksa no-op döner; cancel + reschedule idempotent.
      void recordActive().catch(() => {});
    }, [load]),
  );

  const streak = state.profile?.current_streak ?? 0;
  const selectedCoreScene = state.planFirstScene;
  const cover = selectedCoreScene && !state.planIsComplete
    ? getSceneCoverSpec(selectedCoreScene).fallbackSource
    : undefined;
  const selectedCoreDuration = getSceneDisplayMinutes(selectedCoreScene);

  // 2026-05-24 — Streak heartbeat sadece streak > 0 iken çalışsın. Önceki
  // versiyon mount'ta loop'u her zaman başlatıyordu; chip render edilmese
  // bile shared value loop CPU/battery harcıyordu. Şimdi: streak değiştikçe
  // loop start/stop.
  useEffect(() => {
    if (streak <= 0 || reduceMotion) {
      cancelAnimation(streakPulse);
      streakPulse.value = 0;
      return;
    }
    // 2026-05-25 (B-EDGE-12) — Önce explicit reset, withRepeat mid-sequence
    // cancellation'da shared value yarım durumda kalabiliyordu (chip frozen
    // mid-pulse). Reset 0'a, sonra loop başlat.
    cancelAnimation(streakPulse);
    streakPulse.value = 0;
    // Streak chip: heartbeat — quick up, quick down, long rest. Mimics
    // a real pulse so the chip feels alive without being annoying.
    // Cycle ~3.5s (yavaşlatma sonrası): 280ms up + 320ms down + 2900ms rest.
    streakPulse.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 280, easing: Easing.out(Easing.quad) }),
        withTiming(0, { duration: 320, easing: Easing.in(Easing.quad) }),
        withDelay(2900, withTiming(0, { duration: 1 })),
      ),
      -1,
      false,
    );
    return () => {
      cancelAnimation(streakPulse);
    };
  }, [streak, streakPulse, reduceMotion]);

  // 2026-05-25 — 2×2 action grid. Önceki "banner cap 2" logic'i kaldırıldı.
  // Şimdi 4 tile hep görünür: Kelime tekrarı / Sürpriz / Günün özeli / Günlük.
  // Her tile rozet (sayı veya ✓) gösterir; yokken sade ikon + label.
  // Tile boş veri ile de tıklanır — kullanıcı tıklayıp ilgili ekranı gezer.
  // 2026-05-26 — Badge cap "99+". Tile.minWidth: 22 → 3+ haneli sayı overflow.
  const vocabBadge =
    state.vocabDue > 0
      ? state.vocabDue > 99
        ? "99+"
        : String(state.vocabDue)
      : null;
  const diaryBadge = state.diaryWrittenToday ? "✓" : null;

  // Empty state — plan yoksa ve done değilse (state hydrated ama plan boş).
  // Yeni kullanıcı / plan generator hata verdi / hot-reload sonrası gibi durumlar.
  const showEmptyState =
    planLoadFailed || (state.hydrated && !state.planFirstScene && !state.planIsComplete);

  useEffect(() => {
    if (reduceMotion) {
      cancelAnimation(streakFlip);
      streakFlip.value = 1;
      return;
    }
    if (streak > 0 && streakFlip.value === 0) {
      // Delay a bit so the flip lands after the entrance animation.
      streakFlip.value = withDelay(
        500,
        withTiming(1, {
          duration: 700,
          easing: Easing.out(Easing.cubic),
        }),
      );
    }
  }, [streak, streakFlip, reduceMotion]);

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]} testID="today-screen">
      <ThemedStatusBar />

      {/* Top bar */}
      <View style={[styles.topBar, stackActions && styles.topBarStacked]}>
        <View style={[styles.topBarLeft, stackActions && styles.topBarLeftStacked]}>
          <Text accessibilityRole="header" style={styles.greeting} numberOfLines={stackActions ? undefined : 1} adjustsFontSizeToFit={!stackActions}>
            {greetingFor(state.hour, t)}
            {state.displayName ? `, ${state.displayName}` : ""}
          </Text>
        </View>
        <View style={[styles.topBarRight, stackActions && styles.topBarRightStacked]}>
          <Pressable
            onPress={() => router.push("/leaderboard" as never)}
            style={({ pressed }) => [
              styles.leaderboardBtn,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={t("today.open_leaderboard")}
            hitSlop={8}
          >
            <Icon name="trophy" size={20} color={tokens.brand.tertiary} />
          </Pressable>
          {streak > 0 ? (
            <Animated.View
              style={[styles.streakChip, streakStyle]}
              accessibilityRole="text"
              accessibilityLabel={t("today.streak_days", { count: String(streak) })}
            >
              <Text
                style={styles.streakChipText}
                accessibilityElementsHidden
                importantForAccessibility="no"
              >
                🔥 {streak}
              </Text>
            </Animated.View>
          ) : null}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        {!planLoading && !planLoadFailed && state.planTotal > 0 && (
          <View style={styles.planStrip}>
            <LearningProgress label={t("today.plan_progress_label")} current={state.planCompleted}
              total={state.planTotal} detail={t("today.plan_progress_detail", { completed: String(state.planCompleted), total: String(state.planTotal) })} />
            {!state.planIsComplete && state.planEstimatedMin > 0 && (
              <Text style={styles.planTime}>{t("today.plan_time_remaining", { minutes: String(state.planEstimatedMin) })}</Text>
            )}
          </View>
        )}
        {/* CORE LOOP v2 — tek ana karar: bugün İngilizce nerede lazım? */}
        {planLoading ? (
          <View style={styles.emptyState} accessibilityLiveRegion="polite">
            <ActivityIndicator color={tokens.brand.primary} />
            <Text style={styles.emptyTitle}>{t("today.plan_loading")}</Text>
            <Pressable
              onPress={() => pushRoute(router, "/home")}
              style={({ pressed }) => [styles.emptyFeedBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={t("today.open_feed")}
            >
              <Text style={styles.emptyFeedText}>{t("today.open_feed")}</Text>
            </Pressable>
          </View>
        ) : !planLoadFailed && state.planFirstScene && !state.planIsComplete ? (
          <Animated.View entering={reduceMotion ? undefined : FadeInDown.duration(250)} style={styles.coreFrame}>
            {cover && <Image source={cover} style={styles.sceneCover} contentFit="cover" contentPosition={{ top: "13%", left: "50%" }} accessible={false} />}
            <View style={styles.coreContent}>
              <View style={styles.coreTopRow}>
                <Text style={styles.coreEyebrow}>
                  {t("today.hero_eyebrow")}
                </Text>
                {selectedCoreScene?.cefrLevel && (
                  <Text style={styles.coreTimeBadgeText}>{selectedCoreScene.cefrLevel}</Text>
                )}
              </View>
              <Text accessibilityRole="header" style={styles.coreTitle}>
                {compactSceneTitle(selectedCoreScene, t("today.scene_fallback"))}
              </Text>
              <Text style={styles.coreSub}>{locale === "tr" ? state.planFirstScene.description : t("today.hero_subtitle")}</Text>

              {state.remainingFree !== null && (
                <Text style={styles.allowance} testID="today-allowance">
                  {state.remainingFree === 0 ? t("today.free_used") : t("today.free_left", { count: String(state.remainingFree) })}
                </Text>
              )}
              <Pressable
                testID="today-start-scene"
                onPress={() => {
                  const scene = selectedCoreScene;
                  if (scene) {
                    pushRoute(router, `/scenario/${scene.lessonId}`);
                  } else {
                    pushRoute(router, "/home");
                  }
                }}
                style={({ pressed }) => [
                  styles.corePrimaryCta,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel={state.remainingFree === 0 ? t("today.quota_options") : t("today.start_scene", {
                  scene: compactSceneTitle(selectedCoreScene, t("today.scene_fallback")),
                })}
              >
                <View style={styles.corePrimaryText}>
                  <Text style={styles.corePrimaryLabel}>
                    {state.remainingFree === 0 ? t("today.quota_options") : t("today.start_short_rehearsal", {
                      minutes: String(selectedCoreDuration),
                    })}
                  </Text>
                </View>
                <Icon
                  name="chevronRight"
                  size={22}
                  color={tokens.text.onPrimary}
                />
              </Pressable>


            </View>
          </Animated.View>
        ) : !planLoadFailed && state.planIsComplete ? (
          <Animated.View
            entering={reduceMotion ? undefined : FadeInDown.duration(420)}
            style={styles.planDone}
          >
            <Text style={styles.planDoneEmoji}>🎉</Text>
            <Text style={styles.planDoneTitle}>{t("today.plan_done_title")}</Text>
            <Text style={styles.planDoneSub}>
              {t("today.plan_done_subtitle")}
            </Text>
            <Pressable
              onPress={() => pushRoute(router, "/home")}
              style={({ pressed }) => [styles.emptyFeedBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={t("today.open_feed")}
            >
              <Text style={styles.emptyFeedText}>{t("today.open_feed")}</Text>
            </Pressable>
          </Animated.View>
        ) : showEmptyState ? (
          // 2026-05-24 — Empty state. Plan hazır değil, "yeni başladın" hissi.
          // Tek CTA: Akış'ı aç. Sertbir hata göstermeyiz; nazikçe yönlendiririz.
          <Animated.View
            entering={reduceMotion ? undefined : FadeInDown.duration(420)}
            style={styles.emptyState}
          >
            <Text style={styles.emptyTitle} accessibilityRole="header">
              {planLoadFailed ? t("common.load_error_title") : t("today.empty_title")}
            </Text>
            <Text style={styles.emptySub}>
              {planLoadFailed ? t("common.load_error_body") : t("today.empty_subtitle")}
            </Text>
            {planLoadFailed ? (
              <Pressable
                onPress={() => void load()}
                style={({ pressed }) => [styles.emptyCta, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={t("common.try_again")}
              >
                <Text style={styles.emptyCtaText}>{t("common.try_again")}</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => pushRoute(router, "/home")}
              style={({ pressed }) => [
                planLoadFailed ? styles.emptyFeedBtn : styles.emptyCta,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={t("today.open_feed")}
            >
              <Text style={planLoadFailed ? styles.emptyFeedText : styles.emptyCtaText}>{t("today.open_feed")}</Text>
            </Pressable>
          </Animated.View>
        ) : null}

        {/* Tek satır banner — priority queue (streak risk > erozyon) */}
        {/* Banner stagger: hero ~420ms → banners drift in 120/180/240/300/360. */}
        {state.streakAtRisk ? (
          <Animated.View entering={reduceMotion ? undefined : FadeInDown.delay(120).duration(360)}>
            <View style={styles.warningBanner}>
              <Icon name="streak" size={14} color={tokens.semantic.warning} />
              <Text style={styles.warningText}>
                {t(
                  state.streakMissedYesterday
                    ? "streak.risk_missed_yesterday"
                    : "today.streak_risk",
                )}
              </Text>
            </View>
            <StreakRescueButton missedYesterday={state.streakMissedYesterday} />
          </Animated.View>
        ) : state.erosionDecay > 0 ? (
          <Animated.View entering={reduceMotion ? undefined : FadeInDown.delay(120).duration(360)}>
            <View style={styles.erosionBanner}>
              <View style={styles.erosionLabelRow}>
                <Icon
                  name="warning"
                  size={12}
                  color={tokens.semantic.error}
                />
              <Text style={styles.erosionLabel}>{t("today.erosion_title")}</Text>
              </View>
              <Text style={styles.erosionText}>
                {state.erosionDroppedLevel
                  ? t("today.erosion_level_drop", {
                      days: String(state.erosionDaysIdle),
                      level: state.erosionDroppedLevel,
                    })
                  : t("today.erosion_decay", {
                      days: String(state.erosionDaysIdle),
                      amount: state.erosionDecay.toFixed(2),
                    })}
              </Text>
            </View>
          </Animated.View>
        ) : null}

        <Animated.View entering={reduceMotion ? undefined : FadeInDown.delay(150).duration(360)}>
          <DailyWordsCard />
        </Animated.View>

        <Text accessibilityRole="header" style={styles.sectionTitle}>{t("today.practice_tools")}</Text>
              <View style={styles.coreQuickRow}>
                <Pressable
                  onPress={() => pushRoute(router, "/real-life")}
                  style={({ pressed }) => [
                    styles.coreQuickAction,
                    stackActions && styles.coreQuickStacked,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={t("today.open_emergency")}
                >
                  <Text style={styles.coreQuickTitle}>{t("today.emergency_title")}</Text>
                  <Text style={styles.coreQuickSub}>
                    {t("today.emergency_subtitle")}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => pushRoute(router, "/mistake-coach")}
                  style={({ pressed }) => [
                    styles.coreQuickAction,
                    stackActions && styles.coreQuickStacked,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={t("today.open_mistake_coach")}
                >
                  <Text style={styles.coreQuickTitle}>{t("today.mistake_dna")}</Text>
                  <Text style={styles.coreQuickSub}>
                    {state.mistakeFocus
                      ? t("today.mistake_today", { mistake: state.mistakeFocus.label })
                      : t("today.mistake_locked")}
                  </Text>
                </Pressable>
              </View>
        {/* 2×2 ACTION GRID — 4 hızlı eylem her zaman görünür.
            Önceki "banner cap 2" 3 ayrı dikey kart üretiyordu (vocab/surprise/
            daily) + 1 diary banner. Şimdi grid: kullanıcı her zaman 4 seçenek
            görür, ilgili olan rozet (sayı / ✓) gösterir. Daha az dikey scroll,
            daha okunaklı hierarchy. */}
        <Animated.View
          entering={reduceMotion ? undefined : FadeInDown.delay(180).duration(360)}
          style={styles.tileGrid}
        >
          <Pressable
            onPress={() => pushRoute(router, "/review")}
            style={({ pressed }) => [styles.tile, stackActions && styles.tileExpanded, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={
              state.vocabDue > 0
                ? t("today.vocab_due", { count: String(state.vocabDue) })
                : t("today.vocab_review")
            }
          >
            <View style={styles.tileInnerHighlight} pointerEvents="none" />
            <View
              style={[
                styles.tileGlowBlob,
                { backgroundColor: tokens.brand.primary },
              ]}
              pointerEvents="none"
            />
            <View style={styles.tileIconRow}>
              <View
                style={[
                  styles.tileIconWrap,
                  { backgroundColor: tokens.brand.primarySoft },
                ]}
              >
                <Icon name="vocab" size={22} color={tokens.brand.primary} />
              </View>
              {vocabBadge ? (
                <View style={styles.tileBadge}>
                  <Text style={styles.tileBadgeText}>{vocabBadge}</Text>
                </View>
              ) : null}
            </View>
            <View>
              <Text style={styles.tileEyebrow}>{t("today.practice")}</Text>
              <Text style={styles.tileTitle}>{t("today.vocabulary")}</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => pushRoute(router, "/accent-lab")}
            style={({ pressed }) => [styles.tile, stackActions && styles.tileExpanded, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={t("today.open_accent_lab")}
          >
            <View style={styles.tileInnerHighlight} pointerEvents="none" />
            <View
              style={[
                styles.tileGlowBlob,
                { backgroundColor: tokens.brand.tertiary },
              ]}
              pointerEvents="none"
            />
            <View style={styles.tileIconRow}>
              <View
                style={[
                  styles.tileIconWrap,
                  { backgroundColor: tokens.brand.tertiarySoft },
                ]}
              >
                <Icon name="message" size={22} color={tokens.brand.tertiary} />
              </View>
            </View>
            <View>
              <Text style={styles.tileEyebrow}>{t("today.listening")}</Text>
              <Text style={styles.tileTitle}>{t("today.accent_lab")}</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => pushRoute(router, "/progress-compare")}
            style={({ pressed }) => [styles.tile, stackActions && styles.tileExpanded, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={t("today.open_progress_compare")}
          >
            <View style={styles.tileInnerHighlight} pointerEvents="none" />
            <View
              style={[
                styles.tileGlowBlob,
                { backgroundColor: tokens.brand.tertiary },
              ]}
              pointerEvents="none"
            />
            <View style={styles.tileIconRow}>
              <View
                style={[
                  styles.tileIconWrap,
                  { backgroundColor: tokens.brand.tertiarySoft },
                ]}
              >
                <Icon
                  name="trending"
                  size={22}
                  color={tokens.brand.tertiary}
                />
              </View>
              <View style={[styles.tileBadge, styles.tileBadgeCyan]}>
                <Text style={styles.tileBadgeText}>{t("today.voice")}</Text>
              </View>
            </View>
            <View>
              <Text style={styles.tileEyebrow}>{t("today.progress")}</Text>
              <Text style={styles.tileTitle}>{t("today.before_after")}</Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => pushRoute(router, "/diary")}
            style={({ pressed }) => [styles.tile, stackActions && styles.tileExpanded, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={
              state.diaryWrittenToday
                ? t("today.diary_done")
                : t("today.open_diary")
            }
          >
            <View style={styles.tileInnerHighlight} pointerEvents="none" />
            <View
              style={[
                styles.tileGlowBlob,
                {
                  backgroundColor: state.diaryWrittenToday
                    ? tokens.brand.tertiary
                    : tokens.text.secondary,
                },
              ]}
              pointerEvents="none"
            />
            <View style={styles.tileIconRow}>
              <View
                style={[
                  styles.tileIconWrap,
                  { backgroundColor: tokens.bg.surfaceContainerHighest },
                ]}
              >
                <Icon
                  name={state.diaryWrittenToday ? "checkmark" : "diary"}
                  size={22}
                  color={
                    state.diaryWrittenToday
                      ? tokens.brand.tertiary
                      : tokens.text.secondary
                  }
                />
              </View>
              {diaryBadge ? (
                <View style={[styles.tileBadge, styles.tileBadgeCyan]}>
                  <Text style={styles.tileBadgeText}>{diaryBadge}</Text>
                </View>
              ) : null}
            </View>
            <View>
              <Text style={styles.tileEyebrow}>{t("today.archive")}</Text>
              <Text style={styles.tileTitle}>{t("today.diary")}</Text>
            </View>
          </Pressable>
        </Animated.View>

        {state.mistakeFocus && (
          <Animated.View entering={reduceMotion ? undefined : FadeInDown.delay(240).duration(360)}>
            <Pressable
              onPress={() => pushRoute(router, "/mistake-coach")}
              style={({ pressed }) => [
                styles.mistakeCoachCard,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={t("today.personal_mistake", {
                mistake: state.mistakeFocus.label,
              })}
            >
              <View style={styles.mistakeCoachTop}>
                <Text style={styles.mistakeCoachEyebrow}>{t("today.mistake_focus_eyebrow")}</Text>
                <Text style={styles.mistakeCoachCount}>
                  {state.mistakeFocus.recentCount}×
                </Text>
              </View>
              <Text style={styles.mistakeCoachTitle}>
                {t("today.focus_only", { mistake: state.mistakeFocus.label })}
              </Text>
              <Text style={styles.mistakeCoachSub}>
                {t("today.start_personal_practice")}
              </Text>
            </Pressable>
          </Animated.View>
        )}

        {/* HAFTALIK İLERLEME — 7 nokta, bu hafta kaç gün pratik yapıldı.
            longest_streak'ten değil, son 7 günün her birinde sahne tamamlandı
            mı bilgisinden gelir. Local profile.current_streak fallback olarak
            kullanılır (gerçek günlük completion verisi yoksa). */}
        <Animated.View
          entering={reduceMotion ? undefined : FadeInDown.delay(280).duration(360)}
          style={styles.weeklyCard}
        >
          <View style={styles.weeklyHeader}>
            <Text style={styles.weeklyLabel}>{t("today.weekly_progress")}</Text>
            <Text style={styles.weeklyCount}>
              {t("today.days_of_seven", { count: String(state.weeklyActiveDays) })}
            </Text>
          </View>
          <View style={styles.weeklyDotsRow}>
            {Array.from({ length: 7 }).map((_, i) => {
              const filled = i < state.weeklyActiveDays;
              return (
                <View
                  key={i}
                  style={[
                    styles.weeklyDot,
                    filled ? styles.weeklyDotFilled : styles.weeklyDotEmpty,
                  ]}
                />
              );
            })}
          </View>
        </Animated.View>

        {/* "Akış'ta keşfet" CTA — kullanıcı plan dışı bir şey istiyorsa */}
        <Animated.View entering={reduceMotion ? undefined : FadeInDown.delay(380).duration(360)}>
          <Pressable
            onPress={() => pushRoute(router, "/home")}
            style={({ pressed }) => [
              styles.exploreCard,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={t("today.explore_feed_label")}
          >
            <View style={styles.exploreIconCircle}>
              <Icon name="explore" size={22} color={tokens.brand.primary} />
            </View>
            <View style={styles.exploreText}>
              <Text style={styles.exploreTitle}>{t("today.explore_feed")}</Text>
              <Text style={styles.exploreSub}>
                {t("today.explore_scenes", { count: String(SCENE_COUNT_DISPLAY) })}
              </Text>
            </View>
            <Icon name="chevronRight" size={20} color={tokens.text.tertiary} />
          </Pressable>
        </Animated.View>

        {/* Rewarded ad CTA — sadece free kullanıcı + aktif rewarded grant yok.
            Aktif grant varsa "Bugün Pro açık ✓" satırı göster (CTA değil,
            durum bildirimi). Premium (RC) kullanıcıya hiçbir şey gösterme. */}
        {state.rewardedActive && state.rewardedExpiresAt ? (
          <Animated.View entering={reduceMotion ? undefined : FadeInDown.delay(440).duration(360)}>
            <View style={styles.rewardedActive}>
              <Icon
                name="checkmark"
                size={16}
                color={tokens.brand.tertiary}
              />
              <Text style={styles.rewardedActiveText}>
                {t("today.pro_active", {
                  time: formatTimeUntil(state.rewardedExpiresAt, locale),
                })}
              </Text>
            </View>
          </Animated.View>
        ) : !state.isPremiumActive ? (
          <Animated.View entering={reduceMotion ? undefined : FadeInDown.delay(440).duration(360)}>
            <Pressable
              onPress={() => void handleWatchRewardedAd()}
              disabled={rewardedLoading}
              style={({ pressed }) => [
                styles.rewardedCta,
                pressed && styles.pressed,
                rewardedLoading && styles.rewardedCtaLoading,
              ]}
              accessibilityRole="button"
              accessibilityLabel={t("today.watch_ad_label")}
            >
              <View style={styles.rewardedIconCircle}>
                <Icon name="play" size={20} color={tokens.brand.tertiary} />
              </View>
              <View style={styles.rewardedText}>
                <Text style={styles.rewardedTitle}>
                  {rewardedLoading ? t("common.loading") : t("today.watch_ad_title")}
                </Text>
                <Text style={styles.rewardedSub}>
                  {t("today.watch_ad_subtitle")}
                </Text>
              </View>
              <Icon name="chevronRight" size={20} color={tokens.text.tertiary} />
            </Pressable>
          </Animated.View>
        ) : null}
      </ScrollView>

      <AdBanner />
      <TabBar active="today" />

      {showTutorial && state.hydrated && (
        <TutorialOverlay
          displayName={state.displayName}
          planTotal={state.planTotal}
          planEstimatedMin={state.planEstimatedMin}
          onDismiss={() => {
            setShowTutorial(false);
            markHomeTutorialSeen().catch(() => {});
          }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: tokens.bg.app },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 14,
  },
  topBarStacked: { flexDirection: "column", alignItems: "stretch", gap: 8 },
  topBarLeft: { flex: 1, marginRight: 8 },
  topBarLeftStacked: { flex: 0, marginRight: 0 },
  topBarRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  topBarRightStacked: { alignSelf: "flex-end" },
  leaderboardBtn: {
    minWidth: 44,
    minHeight: 44,
    padding: 6,
    borderRadius: tokens.radius.full,
    backgroundColor: tokens.bg.surfaceContainer,
    borderWidth: 1,
    borderColor: tokens.border.outline,
    alignItems: "center",
    justifyContent: "center",
  },
  greeting: {
    fontSize: 27,
    fontFamily: tokens.font.display,
    fontWeight: tokens.weight.black,
    color: tokens.text.primary,
    letterSpacing: -0.6,
  },
  // 2026-05-24 — Renk diet: streak chip pembe → cyan. Pembe artık sadece
  // "şu anki tek aksiyon" (CTA) için ayrılıyor. Streak başarı/devamlılık
  // göstergesi olduğu için cyan (success accent) daha doğru semantik.
  streakChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: tokens.radius.full,
    backgroundColor: tokens.brand.tertiarySoft,
    borderWidth: 1,
    borderColor: tokens.brand.tertiary,
  },
  streakChipText: {
    fontSize: 13,
    fontWeight: tokens.weight.extrabold,
    color: tokens.brand.tertiary,
    letterSpacing: 0.3,
  },

  scroll: {
    paddingHorizontal: 20,
    paddingBottom: 28,
    gap: 16,
  },
  pressed: { opacity: 0.86, transform: [{ scale: 0.98 }] },

  planStrip: { paddingVertical: 4, gap: 6 },
  planTime: { fontSize: 12, color: tokens.text.secondary },
  sectionTitle: { fontSize: 19, fontFamily: tokens.font.display, color: tokens.text.primary, fontWeight: tokens.weight.bold, marginTop: 6 },
  coreFrame: {
    borderRadius: tokens.radius.lg,
    backgroundColor: tokens.bg.surfaceContainer,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: tokens.border.outlineVariant,
    overflow: "hidden",
  },
  allowance: { color: tokens.text.secondary, fontSize: 14, lineHeight: 20 },
  sceneCover: { width: "100%", height: 124 },
  coreContent: {
    padding: 18,
    gap: 12,
    backgroundColor: tokens.bg.surfaceContainer,
  },
  coreTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  coreEyebrow: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: tokens.weight.extrabold,
    color: tokens.brand.primary,
    letterSpacing: 1.5,
  },
  coreTimeBadgeText: {
    fontSize: 11,
    fontWeight: tokens.weight.extrabold,
    color: tokens.text.primary,
    letterSpacing: 0.3,
  },
  coreTitle: {
    fontSize: 24,
    fontWeight: tokens.weight.bold,
    color: tokens.text.primary,
    fontFamily: tokens.font.display,
    letterSpacing: -0.7,
  },
  coreSub: { fontSize: 16, color: tokens.text.secondary, lineHeight: 23 },
  corePrimaryCta: {
    marginTop: 2,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: tokens.radius.full,
    backgroundColor: tokens.brand.primary,
    minHeight: 52,
  },
  corePrimaryText: {
    flex: 1,
    gap: 2,
  },
  corePrimaryLabel: {
    fontSize: 15,
    fontWeight: tokens.weight.black,
    color: tokens.brand.onPrimary,
    letterSpacing: -0.1,
  },
  coreQuickRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  coreQuickAction: {
    flexBasis: 138,
    flexGrow: 1,
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: tokens.bg.surfaceContainer,
    borderWidth: 1,
    borderColor: tokens.border.outlineVariant,
    gap: 3,
  },
  coreQuickStacked: { flexBasis: "100%" },
  coreQuickTitle: {
    fontSize: 15,
    fontWeight: tokens.weight.extrabold,
    color: tokens.text.primary,
    letterSpacing: -0.1,
  },
  coreQuickSub: {
    fontSize: 14,
    color: tokens.text.secondary,
    lineHeight: 20,
  },

  planDone: {
    paddingVertical: 24,
    paddingHorizontal: 18,
    borderRadius: tokens.radius.lg,
    backgroundColor: tokens.brand.tertiarySoft,
    borderWidth: 1,
    borderColor: tokens.brand.tertiary,
    alignItems: "center",
    gap: 6,
    // Premium: cyan halo + lifted drop shadow + tighter radius.
    // shadowOffset 0,4 ile "havada lebileyen" hissi.
    shadowColor: tokens.brand.tertiary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 14,
    elevation: 8,
    overflow: "hidden",
    position: "relative",
  },
  planDoneEmoji: { fontSize: 36 },
  planDoneTitle: {
    fontSize: 18,
    fontWeight: tokens.weight.extrabold,
    color: tokens.brand.tertiary,
    letterSpacing: -0.3,
  },
  planDoneSub: {
    fontSize: 13,
    color: tokens.text.secondary,
    textAlign: "center",
    lineHeight: 18,
  },

  // Warning/erosion banners
  warningBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: tokens.radius.full,
    backgroundColor: tokens.semantic.warningContainer,
    borderWidth: 1,
    borderColor: tokens.semantic.warning,
    alignSelf: "center",
  },
  // Banner label row — icon + text combo used across surprise/daily/vocab/diary
  bannerLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  erosionLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginBottom: 4,
  },
  // Explore card icon circle — replaces standalone emoji
  exploreIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: tokens.brand.primarySoft,
    borderWidth: 1,
    borderColor: tokens.brand.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  warningText: {
    fontSize: 12,
    fontWeight: tokens.weight.bold,
    color: tokens.semantic.warning,
    letterSpacing: 0.3,
  },
  erosionBanner: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: tokens.radius.lg,
    backgroundColor: tokens.semantic.errorContainer,
    borderWidth: 1,
    borderColor: tokens.semantic.error,
    gap: 4,
  },
  erosionLabel: {
    fontSize: 10,
    fontWeight: tokens.weight.extrabold,
    color: tokens.semantic.error,
    letterSpacing: 1.2,
  },
  erosionText: {
    fontSize: 13,
    fontWeight: tokens.weight.bold,
    color: tokens.text.primary,
    letterSpacing: -0.1,
    lineHeight: 17,
  },

  // Sürpriz
  surpriseBanner: {
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: tokens.radius.lg,
    backgroundColor: tokens.brand.primarySoft,
    borderWidth: 1.5,
    borderColor: tokens.brand.primary,
    gap: 4,
    shadowColor: tokens.brand.primary,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.4,
    shadowRadius: 14,
    elevation: 4,
  },
  surpriseLabel: {
    fontSize: 10,
    fontWeight: tokens.weight.extrabold,
    color: tokens.brand.primary,
    letterSpacing: 1.5,
  },
  surpriseTitle: {
    fontSize: 15,
    fontWeight: tokens.weight.extrabold,
    color: tokens.text.primary,
    lineHeight: 19,
    letterSpacing: -0.2,
  },

  // Daily exclusive
  dailyBanner: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: tokens.radius.lg,
    backgroundColor: tokens.brand.tertiarySoft,
    borderWidth: 1,
    borderColor: tokens.brand.tertiary,
    gap: 4,
  },
  dailyLabel: {
    fontSize: 10,
    fontWeight: tokens.weight.bold,
    color: tokens.brand.tertiary,
    letterSpacing: 1.2,
  },
  dailyTitle: {
    fontSize: 14,
    fontWeight: tokens.weight.extrabold,
    color: tokens.text.primary,
    lineHeight: 18,
    letterSpacing: -0.2,
  },

  // Vocab
  vocabBanner: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: tokens.radius.lg,
    backgroundColor: tokens.semantic.warningContainer,
    borderWidth: 1,
    borderColor: tokens.semantic.warning,
    gap: 4,
  },
  vocabLabel: {
    fontSize: 10,
    fontWeight: tokens.weight.extrabold,
    color: tokens.semantic.warning,
    letterSpacing: 1.2,
  },
  vocabText: {
    fontSize: 14,
    fontWeight: tokens.weight.bold,
    color: tokens.text.primary,
    letterSpacing: -0.1,
  },

  // Diary nudge — ciddi/yetişkin minimal banner. Day One app referansı.
  // 2026-05-24 — Renk diet: aktif state'in pembe sol stripe'ı kaldırıldı.
  // Pembe artık sadece Plan Hero için ayrılıyor (primary CTA tek odak). Diary
  // nudge'da pembe sadece ikonda; kart kendisi neutral surface.
  diaryNudge: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: tokens.radius.lg,
    backgroundColor: tokens.bg.surfaceContainer,
    borderWidth: 1,
    borderColor: tokens.border.outlineVariant,
    gap: 2,
  },
  diaryNudgeLabel: {
    fontSize: 10,
    fontWeight: tokens.weight.extrabold,
    color: tokens.text.tertiary,
    letterSpacing: 1.4,
  },
  diaryNudgeText: {
    fontSize: 14,
    fontWeight: tokens.weight.semibold,
    color: tokens.text.primary,
    letterSpacing: -0.1,
  },
  diaryDone: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: tokens.radius.lg,
    backgroundColor: tokens.bg.surfaceContainerLow,
    borderWidth: 1,
    borderColor: tokens.brand.tertiarySoft,
    gap: 2,
  },
  diaryDoneLabel: {
    fontSize: 10,
    fontWeight: tokens.weight.bold,
    color: tokens.brand.tertiary,
    letterSpacing: 1.4,
  },
  diaryDoneText: {
    fontSize: 13,
    color: tokens.text.secondary,
    letterSpacing: -0.1,
  },

  // 2026-05-25 — 2×2 action grid stilleri (modernize redesign).
  // Eski vocab/surprise/daily/diary banner stilleri korunuyor (geri dönüş
  // gerekirse erişilebilir), ama yeni tasarımda kullanılmıyor.
  tileGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
    marginTop: 4,
  },
  // 2026-05-25 — 3D depth pass. Eski flat tile → multi-layer:
  //   • SurfaceContainerHigh (daha açık) backgroundColor
  //   • Daha kalın gölge + offset (lifted card)
  //   • Inner highlight top edge (Apple HIG bevel)
  //   • Inner radial-style accent blob (alt sağ köşede color tint)
  tile: {
    flexBasis: "46%",
    flexGrow: 1,
    minHeight: 124,
    gap: 14,
    backgroundColor: tokens.bg.surfaceContainer,
    borderWidth: 1,
    borderColor: tokens.border.outlineVariant,
    borderRadius: 22,
    padding: 16,
    justifyContent: "space-between",
    overflow: "hidden",
    position: "relative",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.07,
    shadowRadius: 6,
    elevation: 1,
  },
  tileExpanded: {
    flexBasis: "100%",
    aspectRatio: undefined,
    minHeight: 124,
    gap: 12,
  },
  // Inner highlight — kart üst kenarında 1px parlak hat (bevel hissi).
  tileInnerHighlight: {
    position: "absolute",
    top: 0,
    left: 1,
    right: 1,
    height: 1,
    backgroundColor: tokens.border.outline,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
  },
  // Alt-sağ köşede tint glow (radial yok RN'de — blurred large circle ile fake).
  tileGlowBlob: {
    position: "absolute",
    bottom: -28,
    right: -28,
    width: 80,
    height: 80,
    borderRadius: 40,
    opacity: 0.12,
  },
  tileIconRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  tileIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    // Icon container'a da hafif shadow — "ikon yüzeyden hafif yukarıda" hissi.
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 3,
  },
  tileBadge: {
    minWidth: 22,
    minHeight: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    paddingVertical: 3,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: tokens.brand.primary,
  },
  tileBadgeCyan: {
    backgroundColor: tokens.brand.tertiary,
  },
  tileBadgeText: {
    fontSize: 11,
    fontWeight: tokens.weight.extrabold,
    color: tokens.text.onPrimary,
    letterSpacing: 0.2,
  },
  tileEyebrow: {
    fontSize: 10,
    fontWeight: tokens.weight.extrabold,
    color: tokens.text.tertiary,
    letterSpacing: 1.2,
    marginBottom: 4,
  },
  tileTitle: {
    fontSize: 16,
    fontWeight: tokens.weight.bold,
    color: tokens.text.primary,
    letterSpacing: -0.2,
    fontFamily: tokens.font.display,
  },

  mistakeCoachCard: {
    padding: 18,
    borderRadius: tokens.radius.lg,
    backgroundColor: tokens.brand.primarySoft,
    borderWidth: 1,
    borderColor: tokens.brand.primary,
    gap: 5,
  },
  mistakeCoachTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  mistakeCoachEyebrow: {
    fontSize: 10,
    fontWeight: tokens.weight.extrabold,
    color: tokens.brand.primary,
    letterSpacing: 1.2,
  },
  mistakeCoachCount: {
    fontSize: 12,
    fontWeight: tokens.weight.extrabold,
    color: tokens.brand.primary,
  },
  mistakeCoachTitle: {
    fontSize: 18,
    fontWeight: tokens.weight.black,
    color: tokens.text.primary,
    fontFamily: tokens.font.display,
  },
  mistakeCoachSub: {
    fontSize: 12,
    color: tokens.text.secondary,
    lineHeight: 17,
  },

  // Haftalık ilerleme widget'ı — 7 nokta + depth pass.
  weeklyCard: {
    backgroundColor: tokens.bg.surfaceContainerHigh,
    borderWidth: 1,
    borderColor: tokens.border.outlineVariant,
    borderRadius: 22,
    padding: 18,
    gap: 14,
    marginTop: 4,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.30,
    shadowRadius: 10,
    elevation: 6,
    overflow: "hidden",
    position: "relative",
  },
  weeklyHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  weeklyLabel: {
    fontSize: 11,
    fontWeight: tokens.weight.extrabold,
    color: tokens.text.primary,
    letterSpacing: 1.5,
  },
  weeklyCount: {
    fontSize: 13,
    color: tokens.text.tertiary,
    fontWeight: tokens.weight.medium,
  },
  weeklyDotsRow: {
    flexDirection: "row",
    gap: 6,
  },
  weeklyDot: {
    flex: 1,
    height: 6,
    borderRadius: 3,
  },
  weeklyDotFilled: {
    backgroundColor: tokens.brand.tertiary,
    shadowColor: tokens.brand.tertiary,
    shadowOpacity: 0.5,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 0 },
  },
  weeklyDotEmpty: {
    backgroundColor: tokens.border.light,
  },

  // Explore CTA
  exploreCard: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 16,
    paddingHorizontal: 16,
    borderRadius: tokens.radius.lg,
    backgroundColor: tokens.bg.surfaceContainer,
    borderWidth: 1,
    borderColor: tokens.border.light,
    gap: 14,
    marginTop: 8,
  },
  exploreEmoji: { fontSize: 28, width: 36, textAlign: "center" },
  exploreText: { flex: 1, gap: 2 },
  exploreTitle: {
    fontSize: 16,
    fontWeight: tokens.weight.extrabold,
    color: tokens.text.primary,
    letterSpacing: -0.3,
  },
  exploreSub: {
    fontSize: 12,
    color: tokens.text.tertiary,
    lineHeight: 16,
  },
  exploreArrow: {
    fontSize: 28,
    color: tokens.text.tertiary,
    fontWeight: tokens.weight.bold,
  },

  // 2026-05-24 — Rewarded ad CTA + active indicator
  rewardedCta: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: tokens.radius.lg,
    backgroundColor: tokens.bg.surfaceContainer,
    borderWidth: 1,
    borderColor: tokens.brand.tertiarySoft,
    gap: 14,
    marginTop: 8,
  },
  rewardedCtaLoading: {
    opacity: 0.6,
  },
  rewardedIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: tokens.brand.tertiarySoft,
    borderWidth: 1,
    borderColor: tokens.brand.tertiary,
    alignItems: "center",
    justifyContent: "center",
  },
  rewardedText: { flex: 1, gap: 2 },
  rewardedTitle: {
    fontSize: 15,
    color: tokens.text.primary,
    fontFamily: tokens.font.display,
    letterSpacing: -0.2,
  },
  rewardedSub: {
    fontSize: 12,
    color: tokens.text.tertiary,
    fontFamily: tokens.font.sans,
    lineHeight: 16,
  },
  rewardedActive: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: tokens.radius.full,
    backgroundColor: tokens.brand.tertiarySoft,
    borderWidth: 1,
    borderColor: tokens.brand.tertiary,
    alignSelf: "center",
    marginTop: 8,
  },
  rewardedActiveText: {
    fontSize: 12,
    color: tokens.brand.tertiary,
    fontFamily: tokens.font.sansBold,
    letterSpacing: 0.3,
  },

  // 2026-05-24 — Empty state (plan yok, done değil — yeni kullanıcı/hata).
  emptyState: {
    paddingVertical: 32,
    paddingHorizontal: 22,
    borderRadius: tokens.radius.lg,
    backgroundColor: tokens.bg.surfaceContainer,
    borderWidth: 1,
    borderColor: tokens.brand.primarySoft,
    alignItems: "center",
    gap: 10,
  },
  emptyTitle: {
    textAlign: "center",
    fontSize: 22,
    color: tokens.text.primary,
    fontFamily: tokens.font.display,
    letterSpacing: -0.4,
  },
  emptySub: {
    fontSize: 14,
    color: tokens.text.secondary,
    textAlign: "center",
    lineHeight: 20,
    fontFamily: tokens.font.sans,
    marginBottom: 8,
  },
  emptyCta: {
    minHeight: 48,
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: tokens.radius.full,
    backgroundColor: tokens.brand.primary,
    shadowColor: tokens.brand.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 10,
    elevation: 4,
  },
  emptyFeedBtn: {
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 22,
    borderRadius: tokens.radius.full,
    borderWidth: 1,
    borderColor: tokens.border.outline,
    backgroundColor: tokens.bg.surfaceContainerHigh,
    justifyContent: "center",
  },
  emptyFeedText: {
    color: tokens.text.primary,
    textAlign: "center",
    fontSize: 15,
    fontWeight: tokens.weight.bold,
  },
  emptyCtaText: {
    textAlign: "center",
    fontSize: 15,
    color: tokens.brand.onPrimary,
    fontFamily: tokens.font.sansExtra,
    letterSpacing: 0.3,
  },
});
