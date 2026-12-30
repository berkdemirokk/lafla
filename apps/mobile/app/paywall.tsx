// Paywall — Lafla Pro monthly + yearly subscription tiers.
//
// 2026-05-23 — Yearly tier added. The Trend Researcher audit flagged that
// shipping monthly-only was leaving ~40% of LTV on the table vs Duolingo Super
// annual. RevenueCat dashboard must have both $rc_monthly and $rc_annual
// packages on the "default" offering (see lib/iap.ts setup checklist).
//
// Tier UX: segmented toggle at the top (Aylık / Yıllık). Default selection
// is "yearly" because it's the strategically preferred plan; the toggle
// switches the single price card content + which PackageId handlePurchase
// dispatches. "%X indirim" pill is computed from same-currency store prices so
// the displayed discount always matches the App Store reality (no risk of
// Apple 3.1.1 misrepresentation if user re-prices in App Store Connect).
//
// Exam Pass one-time purchase was removed from this build because no real
// non-consumable IAP product is configured in App Store Connect yet; shipping
// it bound to the yearly subscription would have been IAP misrepresentation
// (Apple Guideline 3.1.1). It will return as a separate non-consumable IAP
// in a later release once the App Store Connect product is provisioned.
//
// The displayed local price is a marketing fallback; the live App Store
// price string from RevenueCat's getOffering() overrides it when available.
//
// Trial copy ("İlk 7 gün ücretsiz") is intentionally OMITTED here. A trial
// must be configured as an introductory offer on the App Store Connect
// product before we can advertise it (Apple Guideline 3.1.1 — IAP truth in
// advertising). When the trial is wired, surface it via getOffering() and
// flip the trialAvailable flag below, not by hardcoding the string.
//
// Social proof: we chose the conservative product-metric option
// ("6 mod, 480+ sahne, sıfır LLM bekleme") over fabricated user counts or
// anonymized testimonials. The other two would be invented numbers /
// invented quotes pre-launch, which is dishonest and risks store review.
// Counts updated 2026-05-20 after the 6-mode radical cut.

import { useEffect, useRef, useState } from "react";
import {
  View,
  useWindowDimensions,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Alert,
  ActivityIndicator,
  Linking,
} from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { ThemedStatusBar } from "../components/ThemedStatusBar";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { trackEvent } from "../lib/analytics";
import { addBreadcrumb } from "../lib/sentry";
import {
  hapticImpact,
  hapticSuccess,
} from "../lib/feedback";
import {
  getOffering,
  isLiveBilling,
  purchasePackage,
  restorePurchasesDetailed,
  type PackageId,
} from "../lib/iap";
import { Icon, type IconName } from "../components/Icon";
import { PaywallSuccessModal } from "../components/PaywallSuccessModal";
import { tokens } from "../theme";
import {
  MODE_COUNT,
  MODE_COUNT_DISPLAY,
  SCENE_COUNT_DISPLAY,
} from "../lib/scene-counts";
import { useSession } from "../lib/useSession";
import {
  IELTS_MOCK_TEST_PRICE_DISPLAY,
  annualDiscount,
  PRO_MONTHLY_PRICE_DISPLAY,
  PRO_YEARLY_PRICE_DISPLAY,
} from "../lib/monetization";
import { useTranslation } from "../lib/i18n";
import { useReduceMotionPreference } from "../lib/use-reduce-motion-preference";

type LivePrices = NonNullable<Awaited<ReturnType<typeof getOffering>>>;

// Feature row — premium icon library (2026-05-23 — brand audit fix).
// Emoji'den semantic IconName'e migrate edildi. Paywall conversion-critical
// surface — premium icon = premium perception = +conversion.
interface FeatureRow {
  icon: IconName;
  titleKey: string;
  subtitleKey: string;
}

const FEATURES: FeatureRow[] = [
  {
    icon: "target",
    titleKey: "paywall.feature.modes_title",
    subtitleKey: "paywall.feature.modes_subtitle",
  },
  {
    icon: "mic",
    titleKey: "paywall.feature.voice_title",
    subtitleKey: "paywall.feature.voice_subtitle",
  },
  {
    icon: "infinite",
    titleKey: "paywall.feature.unlimited_title",
    subtitleKey: "paywall.feature.unlimited_subtitle",
  },
  {
    icon: "trending",
    titleKey: "paywall.feature.ielts_title",
    subtitleKey: "paywall.feature.ielts_subtitle",
  },
  {
    icon: "shield",
    titleKey: "paywall.feature.streak_title",
    subtitleKey: "paywall.feature.streak_subtitle",
  },
];

export default function PaywallScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const reduceMotion = useReduceMotionPreference();
  // 2026-05-26 — Anonymous user (auth.tsx → "Atla") restore'u cross-device
  // çalışamaz çünkü RC user ID yok. Banner ile uyar, satın almadan önce
  // hesap açmaya yönlendir. Apple 3.1.1 risk azaltıcı.
  const { session } = useSession();
  const isAnonymous = !session;
  // 2026-05-20 — switch-trigger #1 context.
  // ?from=intro: intro Match sahnesi → paywall → kapat butonu /home'a
  // router.replace ile gider (back stack boş çünkü onboarding hep replace).
  // Diğer durumlarda eski davranış (router.back()).
  const { from } = useLocalSearchParams<{ from?: string }>();
  const isFromIntro = from === "intro";
  // 2026-05-21 — free quota gate. Sahne limiti dolduğunda paywall'a
  // yönlendirildiyse hero copy farklı (loss-aversion vs upsell).
  const isFromQuota = from === "quota";
  // 2026-05-21 — premium feature gate: IELTS band tahmini veya verdict
  // detaylı analiz isteyince. Bu route'larda value-specific hero copy.
  const isFromIeltsBand = from === "ielts-band";
  const isFromVerdict = from === "verdict-feedback";
  const isFromHardMode = from === "hard-mode";
  const isFromWeakness = from === "weakness";
  const handleClose = () => {
    hapticImpact("light");
    // 2026-05-25 (B-PAY-6) — Apple 3.1.1 gereği: kullanıcı paywall'dan
    // ÇIKABİLMELİ. Önceki versiyon router.back() çağırıyordu; ama scenario
    // ve diğer trigger'lar `router.replace("/paywall?from=...")` ile
    // geliyor → navigation stack'te geri gidecek yer yok → kullanıcı
    // sıkışır. canGoBack() false ise /today'e fallback.
    if (isFromIntro || !router.canGoBack()) {
      router.replace("/today" as never);
    } else {
      router.back();
    }
  };
  // Tier selection — yearly is the default because it's the strategically
  // preferred plan (better LTV + lower churn signal). User can switch to
  // monthly via the toggle.
  const [selectedPackage, setSelectedPackage] = useState<PackageId>("yearly");
  const [loading, setLoading] = useState(false);
  const purchaseInFlightRef = useRef(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [live, setLive] = useState<boolean | null>(null);
  // 2026-05-25 (B-PAY-7) — Offering fetch fail durumunda kullanıcıya retry
  // sun, sessizce fallback fiyatla CTA'yı tıklatma.
  const [offeringFailed, setOfferingFailed] = useState(false);
  const [offeringLoading, setOfferingLoading] = useState(true);
  const offeringInFlightRef = useRef(false);
  // Both tiers stored — toggle switches the displayed card without re-fetch.
  const [livePrices, setLivePrices] = useState<LivePrices>({
    monthly: null,
    yearly: null,
  });

  // Trial availability — RevenueCat offering'inden okunur. ASC'de intro
  // offer tanımlandığında otomatik canlanır; yokken sessizce gizli kalır.
  // Apple Guideline 3.1.1: trial reklamı sadece ASC'de gerçekten konfigüre
  // edildiğinde gösterilebilir — bu logic onu garantiler.
  // 2026-05-24 — Aktif seçili plana göre trialDays okunur (yıllık trial
  // genelde yıllık plana bağlı, aylığa bağlı olabiliyor — ikisini de oku).

  // Entrance animation — hero fades + lifts on mount.
  const heroOpacity = useSharedValue(0);
  const heroTranslate = useSharedValue(12);
  const cardOpacity = useSharedValue(0);
  const cardTranslate = useSharedValue(16);
  const featuresOpacity = useSharedValue(0);
  const proofOpacity = useSharedValue(0);

  // CTA pulse — subtle scale 1.0 ↔ 1.03 to draw the eye without nagging.
  const ctaScale = useSharedValue(1);

  const loadOffering = async () => {
    if (offeringInFlightRef.current) return;
    offeringInFlightRef.current = true;
    setOfferingLoading(true);
    setOfferingFailed(false);
    // Do not keep stale store prices or let the user buy while reloading.
    setLivePrices({ monthly: null, yearly: null });
    try {
      const isLive = await isLiveBilling();
      setLive(isLive);
      if (!isLive) {
        // Development previews can show placeholders, never use them in production.
        if (!__DEV__) setOfferingFailed(true);
        return;
      }
      const offering = await getOffering();
      const monthly = offering?.monthly?.price ? offering.monthly : null;
      const yearly = offering?.yearly?.price ? offering.yearly : null;
      if (!monthly && !yearly) {
        setOfferingFailed(true);
        return;
      }
      setLivePrices({ monthly, yearly });
      // Keep a valid prior selection if both plans exist, otherwise select
      // the only product actually available.
      if (!yearly || !monthly) {
        setSelectedPackage(yearly ? "yearly" : "monthly");
      }
    } catch {
      setLive(null);
      setOfferingFailed(true);
    } finally {
      offeringInFlightRef.current = false;
      setOfferingLoading(false);
    }
  };

  useEffect(() => {
    void trackEvent("paywall_viewed").catch(() => {});
    void loadOffering();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (reduceMotion) {
      cancelAnimation(ctaScale);
      heroOpacity.value = 1;
      heroTranslate.value = 0;
      cardOpacity.value = 1;
      cardTranslate.value = 0;
      featuresOpacity.value = 1;
      proofOpacity.value = 1;
      ctaScale.value = 1;
      return;
    }
    // Staggered entrance — hero → card → features → proof.
    heroOpacity.value = withTiming(1, {
      duration: 360,
      easing: Easing.out(Easing.cubic),
    });
    heroTranslate.value = withTiming(0, {
      duration: 360,
      easing: Easing.out(Easing.cubic),
    });
    cardOpacity.value = withDelay(
      140,
      withTiming(1, { duration: 380, easing: Easing.out(Easing.cubic) }),
    );
    cardTranslate.value = withDelay(
      140,
      withTiming(0, { duration: 380, easing: Easing.out(Easing.cubic) }),
    );
    featuresOpacity.value = withDelay(
      260,
      withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) }),
    );
    proofOpacity.value = withDelay(
      380,
      withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) }),
    );

    // Pulse — starts after entrance settles, loops indefinitely.
    ctaScale.value = withDelay(
      700,
      withRepeat(
        withSequence(
          withTiming(1.03, {
            duration: 800,
            easing: Easing.inOut(Easing.quad),
          }),
          withTiming(1.0, {
            duration: 800,
            easing: Easing.inOut(Easing.quad),
          }),
        ),
        -1,
        false,
      ),
    );
  }, [
    heroOpacity,
    heroTranslate,
    cardOpacity,
    cardTranslate,
    featuresOpacity,
    proofOpacity,
    ctaScale,
    reduceMotion,
  ]);

  const heroStyle = useAnimatedStyle(() => ({
    opacity: heroOpacity.value,
    transform: [{ translateY: heroTranslate.value }],
  }));
  const cardStyle = useAnimatedStyle(() => ({
    opacity: cardOpacity.value,
    transform: [{ translateY: cardTranslate.value }],
  }));
  const featuresStyle = useAnimatedStyle(() => ({
    opacity: featuresOpacity.value,
  }));
  const proofStyle = useAnimatedStyle(() => ({
    opacity: proofOpacity.value,
  }));
  const ctaStyle = useAnimatedStyle(() => ({
    transform: [{ scale: ctaScale.value }],
  }));

  const handlePurchase = async (selected: PackageId) => {
    if (purchaseInFlightRef.current || offeringInFlightRef.current) return;
    // The retry action loads store data; it never initiates a purchase.
    if (offeringFailed || (!preview && !livePrices[selected]?.price)) {
      hapticImpact("light");
      await loadOffering();
      return;
    }
    hapticImpact("medium");
    purchaseInFlightRef.current = true;
    setLoading(true);
    void trackEvent("purchase_initiated", { plan: selected }).catch(() => {});
    // Sentry breadcrumb: ödeme akışı başladı. Apple Sandbox / Sandbox tester
    // ile reproduce edemediğimiz prod purchase fail'leri için zincir bırak.
    addBreadcrumb({
      category: "iap",
      message: "purchase_initiated",
      data: { plan: selected, fromIntro: isFromIntro },
    });
    try {
      // StoreKit is user-driven and cannot be cancelled safely by a JS timer.
      // Wait for RevenueCat's definitive success, cancel, or error result.
      const result = await purchasePackage(selected);
      if (result.ok) {
        hapticSuccess();
        void trackEvent("purchase_success", { plan: selected }).catch(() => {});
        // 2026-05-24 — Alert.alert yerine custom full-screen celebration modal.
        // Modal CTA basıldığında navigation logic devreye girer (handleSuccessClose).
        setShowSuccess(true);
        return;
      }
      if (result.cancelled) {
        void trackEvent("purchase_failed", {
          plan: selected,
          reason: "cancelled",
        }).catch(() => {});
        return;
      }
      void trackEvent("purchase_failed", {
        plan: selected,
        reason: result.error ?? "unknown",
      }).catch(() => {});
      Alert.alert(
        t("paywall.alert.purchase_failed_title"),
        result.error ?? t("paywall.alert.purchase_failed_body"),
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : t("paywall.alert.unknown_error");
      void trackEvent("purchase_failed", {
        plan: selected,
        reason: msg,
      }).catch(() => {});
      Alert.alert(t("common.error"), msg);
    } finally {
      purchaseInFlightRef.current = false;
      setLoading(false);
    }
  };

  // Success modal kapanışı — intro akışındaysa /today'e push, değilse back.
  // Modal'da kullanıcı "Hadi başla" basana kadar açık kalır; haptic ve
  // navigation burada zincirleniyor.
  const handleSuccessClose = () => {
    setShowSuccess(false);
    if (isFromIntro) {
      router.replace("/today" as never);
    } else {
      router.back();
    }
  };

  const handleRestore = async () => {
    if (purchaseInFlightRef.current) return;
    purchaseInFlightRef.current = true;
    hapticImpact("light");
    setLoading(true);
    try {
      // 2026-05-25 (B-PAY-2) — Detailed restore: network/SDK fail "yok" değil
      // "tekrar dene" sun. Apple Guideline 3.1.1 ihlali riskini düşür.
      const result = await restorePurchasesDetailed();
      if (!result.ok) {
        Alert.alert(
          t("settings.alert.restore_failed_title"),
          t("settings.alert.restore_failed_body"),
        );
        return;
      }
      if (result.active) {
        hapticSuccess();
        Alert.alert(
          t("settings.alert.restore_success_title"),
          t("settings.alert.restore_success_body"),
        );
      } else {
        Alert.alert(
          t("settings.alert.restore_none_title"),
          t("settings.alert.restore_none_body"),
        );
      }
    } catch {
      Alert.alert(t("common.error"), t("settings.alert.restore_failed_body"));
    } finally {
      purchaseInFlightRef.current = false;
      setLoading(false);
    }
  };

  // ─── Derived price + discount display ─────────────────────────────
  const preview = __DEV__ && live === false && !offeringLoading;
  const pendingPrice = offeringLoading
    ? t("common.loading")
    : t("paywall.alert.price_title");
  const monthlyUnavailable = !offeringLoading && !preview && !livePrices.monthly?.price;
  const yearlyUnavailable = !offeringLoading && !preview && !livePrices.yearly?.price;
  const monthlyDisabled = loading || offeringLoading || monthlyUnavailable;
  const yearlyDisabled = loading || offeringLoading || yearlyUnavailable;
  const ctaDisabled = loading || offeringLoading;
  const monthlyPriceStr = livePrices.monthly?.price || (preview ? PRO_MONTHLY_PRICE_DISPLAY : pendingPrice);
  const yearlyPriceStr = livePrices.yearly?.price || (preview ? PRO_YEARLY_PRICE_DISPLAY : pendingPrice);
  const yearlyPerMonthDisplay = livePrices.yearly?.perMonth
    ? t("paywall.per_month", { price: livePrices.yearly.perMonth }) : null;
  const discountPct = annualDiscount(livePrices.monthly, livePrices.yearly);
  const showDiscountBadge = discountPct > 0;

  // What's actually displayed inside the card (changes with toggle).
  const { width, fontScale } = useWindowDimensions();
  const stackPlans = width < 370 || fontScale > 1.15;
  const isYearly = selectedPackage === "yearly";
  const cardPrice = isYearly ? yearlyPriceStr : monthlyPriceStr;
  // 2026-05-24 — aylık seçili altyazı sadelik: "Aylık abonelik" duplikasyonu
  // yerine "Esnek, istediğin zaman dur" → kullanıcı esnekliği görür.
  const cardPriceLocal = isYearly
    ? yearlyPerMonthDisplay
    : t("paywall.monthly_flexible");
  const cardEyebrow = isYearly
    ? t("paywall.yearly_subscription")
    : t("paywall.monthly_subscription");
  const cardReassurance = isYearly
    ? t("paywall.yearly_reassurance")
    : t("paywall.monthly_reassurance");

  // Trial: aktif seçili plana göre, yoksa diğer plandan oku. Sadece >0 gün
  // olduğunda göster.
  const activeTrialDays = isYearly
    ? livePrices.yearly?.trialDays
    : livePrices.monthly?.trialDays;
  const trialAvailable = activeTrialDays != null && activeTrialDays > 0;
  const trialLabel = trialAvailable
    ? t("paywall.trial_label", { days: String(activeTrialDays) })
    : null;

  const ctaLabel = ctaDisabled
    ? t("common.loading")
    : !preview && !livePrices[selectedPackage]?.price
      ? t("common.try_again")
      : trialAvailable
        ? t("paywall.trial_cta", { days: String(activeTrialDays) })
        : isYearly
          ? t("paywall.start_yearly")
          : t("paywall.start_monthly");
  const renewalPeriodLabel = isYearly
    ? t("paywall.period_yearly")
    : t("paywall.period_monthly");

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <ThemedStatusBar />

      <View style={styles.header}>
        <Pressable
          onPress={handleClose}
          style={styles.closeBtn}
          accessibilityRole="button"
          accessibilityLabel={isFromIntro ? t("paywall.skip_for_now") : t("paywall.close")}
        >
          <Text style={styles.closeText}>×</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {/* HERO — context-aware copy.
            intro: ilk sahne sonrası value-after teklif
            quota: günlük free sahne dolduktan sonra loss-aversion mesaj
            default: cold paywall */}
        <Animated.View style={[styles.hero, heroStyle]}>
          {isFromIeltsBand && livePrices.monthly?.price ? (
            <>
              <Text style={styles.title}>{t("paywall.hero.ielts_title", {
                price: monthlyPriceStr,
              })}</Text>
              <Text style={styles.subtitle}>{t("paywall.hero.ielts_subtitle", {
                mockPrice: IELTS_MOCK_TEST_PRICE_DISPLAY,
                price: monthlyPriceStr,
              })}</Text>
            </>
          ) : isFromHardMode ? (
            <>
              <Text style={styles.title}>{t("paywall.hero.hard_title")}</Text>
              <Text style={styles.subtitle}>{t("paywall.hero.hard_subtitle")}</Text>
            </>
          ) : isFromWeakness ? (
            <>
              <Text style={styles.title}>{t("paywall.hero.weakness_title")}</Text>
              <Text style={styles.subtitle}>{t("paywall.hero.weakness_subtitle")}</Text>
            </>
          ) : isFromVerdict ? (
            <>
              <Text style={styles.title}>{t("paywall.hero.verdict_title")}</Text>
              <Text style={styles.subtitle}>{t("paywall.hero.verdict_subtitle")}</Text>
            </>
          ) : isFromQuota ? (
            <>
              <Text style={styles.title}>{t("paywall.hero.quota_title")}</Text>
              <Text style={styles.subtitle}>{t("paywall.hero.quota_subtitle")}</Text>
            </>
          ) : (
            <>
              <Text style={styles.title}>{t("paywall.hero.default_title")}</Text>
              <Text style={styles.subtitle}>{t("paywall.hero.default_subtitle")}</Text>
            </>
          )}
        </Animated.View>

        {/* 2026-05-26 — Anonymous (hesapsız) user uyarısı.
            Hesap, abonelik eşleştirmesini daha güvenli yapar; ancak kullanıcı
            hesapsız satın almayı da Apple ID üzerinden restore edebilir. */}
        {isAnonymous && (
          <Animated.View style={[styles.anonNotice, cardStyle]}>
            <Icon
              name="warning"
              size={16}
              color={tokens.brand.tertiary}
            />
            <View style={styles.anonNoticeBody}>
              <Text style={styles.anonNoticeTitle}>{t("paywall.account_title")}</Text>
              <Text style={styles.anonNoticeText}>{t("paywall.account_body")}</Text>
              <Pressable
                onPress={() => {
                  hapticImpact("light");
                  router.replace("/auth" as never);
                }}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t("paywall.account_cta_label")}
              >
                <Text style={styles.anonNoticeLink}>{t("paywall.account_cta")}</Text>
              </Pressable>
            </View>
          </Animated.View>
        )}

        {/* PLAN TOGGLE — Aylık / Yıllık. Yearly default so the better-LTV
            tier is visually anchored first. Tapping a segment changes which
            card content + CTA target is active. */}
        <Animated.View style={[styles.toggleRow, stackPlans && styles.stackPlans, cardStyle]}>
          <Pressable
            onPress={() => {
              if (monthlyDisabled) return;
              hapticImpact("light");
              setSelectedPackage("monthly");
              void trackEvent("paywall_plan_toggle", { plan: "monthly" }).catch(
                () => {},
              );
            }}
            style={[
              styles.toggleSegment,
              !isYearly && styles.toggleSegmentActive,
              monthlyDisabled && styles.toggleSegmentDisabled,
            ]}
            disabled={monthlyDisabled}
            accessibilityRole="button"
            accessibilityState={{ selected: !isYearly, disabled: monthlyDisabled }}
            accessibilityLabel={monthlyUnavailable
              ? t("paywall.plan_unavailable", { plan: t("paywall.monthly_plan") })
              : t("paywall.monthly_plan")}
          >
            <Text
              style={[
                styles.toggleSegmentText,
                !isYearly && styles.toggleSegmentTextActive,
              ]}
            >
              {t("paywall.monthly")}
            </Text>
            {monthlyUnavailable && !offeringFailed && (
              <Text style={styles.unavailableText}>{t("paywall.unavailable_short")}</Text>
            )}
          </Pressable>
          <Pressable
            onPress={() => {
              if (yearlyDisabled) return;
              hapticImpact("light");
              setSelectedPackage("yearly");
              void trackEvent("paywall_plan_toggle", { plan: "yearly" }).catch(
                () => {},
              );
            }}
            style={[
              styles.toggleSegment,
              isYearly && styles.toggleSegmentActive,
              yearlyDisabled && styles.toggleSegmentDisabled,
            ]}
            disabled={yearlyDisabled}
            accessibilityRole="button"
            accessibilityState={{ selected: isYearly, disabled: yearlyDisabled }}
            accessibilityLabel={
              yearlyUnavailable
                ? t("paywall.plan_unavailable", { plan: t("paywall.yearly_plan") })
                : showDiscountBadge
                ? t("paywall.yearly_plan_discount", { percent: String(discountPct) })
                : t("paywall.yearly_plan")
            }
          >
            <Text
              style={[
                styles.toggleSegmentText,
                isYearly && styles.toggleSegmentTextActive,
              ]}
            >
              {t("paywall.yearly")}
            </Text>
            {yearlyUnavailable && !offeringFailed && (
              <Text style={styles.unavailableText}>{t("paywall.unavailable_short")}</Text>
            )}
            {showDiscountBadge && (
              <View style={styles.discountBadge}>
                <Text style={styles.discountBadgeText}>−%{discountPct}</Text>
              </View>
            )}
          </Pressable>
        </Animated.View>

        {/* LAFLA PRO CARD — content changes with toggle. */}
        <Animated.View style={[styles.planCard, cardStyle]}>
          {/* Premium inner highlight — 1px üst beyaz hat, iOS button bevel.
              Pembe halo arkasında "ışık alıyor" izlenimi. */}
          <View style={styles.planCardHighlight} pointerEvents="none" />
          <View style={styles.planGlow} pointerEvents="none" />

          <View style={styles.planHeader}>
            <View>
              <Text style={styles.planName}>Lafla Pro</Text>
              <Text style={styles.planEyebrow}>{cardEyebrow}</Text>
            </View>
            <View style={styles.popularPill}>
              <Text style={styles.popularPillText}>
                {/* 2026-05-25 (B-PAY-14) — "EN İYİ DEĞER" sadece gerçek
                    indirim varsa. Yearly ASC'de yanlışlıkla pahalı set
                    edildiyse Apple 3.1.1 misrepresentation flag riski. */}
                {isYearly
                  ? showDiscountBadge
                    ? t("paywall.best_value")
                    : t("paywall.yearly_badge")
                  : t("paywall.flexible_badge")}
              </Text>
            </View>
          </View>

          <View style={styles.priceRow}>
            <Text style={styles.planPrice}>{cardPrice}</Text>
          </View>
          {offeringFailed && (
            <Text style={styles.offerError} accessibilityRole="alert" accessibilityLiveRegion="polite">
              {t("paywall.alert.network_body")}
            </Text>
          )}
          {!offeringLoading && !offeringFailed && cardPriceLocal && <Text style={styles.planPriceLocal}>{cardPriceLocal}</Text>}

          {trialAvailable && trialLabel && (
            <View style={styles.trialPill}>
              <Text style={styles.trialPillText}>{trialLabel}</Text>
            </View>
          )}

          {!offeringLoading && !offeringFailed && <Text style={styles.planReassurance}>{cardReassurance}</Text>}
        </Animated.View>

        {/* CTA */}
        <View style={styles.cta}>
          <Animated.View style={ctaStyle}>
            <Pressable
              style={({ pressed }) => [
                styles.ctaButton,
                pressed && styles.ctaButtonPressed,
                ctaDisabled && styles.ctaButtonDisabled,
              ]}
              onPress={() => void handlePurchase(selectedPackage)}
              disabled={ctaDisabled}
              accessibilityRole="button"
              accessibilityLabel={ctaLabel}
              accessibilityState={{ disabled: ctaDisabled, busy: ctaDisabled }}
            >
              <Text style={styles.ctaLabel}>{ctaLabel}</Text>
            </Pressable>
          </Animated.View>

          {ctaDisabled && (
            <ActivityIndicator
              style={{ marginTop: 12 }}
              color={tokens.brand.primary}
            />
          )}

          <Pressable
            style={styles.restoreBtn}
            onPress={handleRestore}
            disabled={loading}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t("paywall.restore")}
          >
            <Text style={styles.restoreText}>{t("paywall.restore")}</Text>
          </Pressable>

          {/* FOOTER — disclaimer + links, ordered by visual weight */}
          <Text style={styles.disclaimer}>{trialAvailable
            ? t("paywall.trial_disclaimer", { days: String(activeTrialDays), price: cardPrice, period: renewalPeriodLabel })
            : t("paywall.disclaimer", { period: renewalPeriodLabel })}</Text>

          <View style={[styles.termsLinks, stackPlans && styles.termsLinksStacked]}>
            <Pressable
              onPress={() =>
                Linking.openURL("https://berkdemirokk.github.io/lafla/terms.html")
              }
              hitSlop={8}
              accessibilityRole="link"
              accessibilityLabel={t("auth.terms")}
            >
              <Text style={styles.termsLink}>{t("auth.terms")}</Text>
            </Pressable>
            {!stackPlans && <Text style={styles.termsDot}> · </Text>}
            <Pressable
              onPress={() =>
                Linking.openURL(
                  "https://berkdemirokk.github.io/lafla/privacy.html",
                )
              }
              hitSlop={8}
              accessibilityRole="link"
              accessibilityLabel={t("auth.privacy")}
            >
              <Text style={styles.termsLink}>{t("auth.privacy")}</Text>
            </Pressable>
          </View>
        </View>

        {/* FEATURES */}
        <Animated.View style={[styles.featureList, featuresStyle]}>
          {FEATURES.map((f) => (
            <View key={f.titleKey} style={styles.feature}>
              <View style={styles.iconCircle}>
                <View style={styles.iconCircleGlow} pointerEvents="none" />
                <Icon
                  name={f.icon}
                  size={22}
                  color={tokens.brand.primary}
                />
              </View>
              <View style={styles.featureCopy}>
                <Text style={styles.featureTitle}>{t(f.titleKey, {
                  modes: String(MODE_COUNT),
                })}</Text>
                <Text style={styles.featureSubtitle}>{t(f.subtitleKey, {
                  scenes: SCENE_COUNT_DISPLAY,
                })}</Text>
              </View>
            </View>
          ))}
        </Animated.View>

        {/* SOCIAL PROOF — product-metric stat (safest pre-launch option).
            2026-05-24 — sayılar lib/scene-counts.ts'ten geliyor. SAMPLE_SCENES
            master array'in length'i değişince paywall + Today + ASC otomatik
            senkron. "0 LLM bekleme" geliştirici-tarafı metriği → kullanıcı
            için "3 sn altı geri bildirim" daha anlamlı (LLM kavramı bilinmiyor). */}
        <Animated.View style={[styles.proofCard, proofStyle]}>
          <View style={[styles.proofRow, stackPlans && styles.proofRowStacked]}>
            <View style={styles.proofStat}>
              <Text style={styles.proofNumber}>{MODE_COUNT_DISPLAY}</Text>
              <Text style={styles.proofLabel}>{t("paywall.modes_label")}</Text>
            </View>
            <View style={[styles.proofDivider, stackPlans && styles.proofDividerStacked]} />
            <View style={styles.proofStat}>
              <Text style={styles.proofNumber}>{SCENE_COUNT_DISPLAY}</Text>
              <Text style={styles.proofLabel}>{t("paywall.scenes_label")}</Text>
            </View>
            <View style={[styles.proofDivider, stackPlans && styles.proofDividerStacked]} />
            <View style={styles.proofStat}>
              <Text style={styles.proofNumberAccent}>{t("paywall.feedback_time")}</Text>
              <Text style={styles.proofLabel}>{t("paywall.feedback_label")}</Text>
            </View>
          </View>
          <Text style={styles.proofCaption}>
            {t("paywall.proof_caption")}
          </Text>
        </Animated.View>

      </ScrollView>

      {/* Custom celebration modal — Alert.alert yerine. */}
      <PaywallSuccessModal visible={showSuccess} onClose={handleSuccessClose} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: tokens.bg.app },
  header: {
    flexDirection: "row",
    justifyContent: "flex-end",
    paddingHorizontal: 12,
    paddingTop: 4,
    height: 48,
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: tokens.bg.surfaceContainer,
    alignItems: "center",
    justifyContent: "center",
  },
  closeText: {
    color: tokens.text.primary,
    fontSize: 24,
    fontWeight: tokens.weight.bold,
    lineHeight: 28,
  },
  content: {
    paddingHorizontal: 20,
    paddingBottom: 40,
  },

  // ---------- HERO ----------
  hero: {
    alignItems: "center",
    paddingTop: 12,
    paddingBottom: 24,
  },
  title: {
    fontSize: 34,
    fontWeight: tokens.weight.black,
    color: tokens.text.primary,
    letterSpacing: -0.6,
    marginBottom: 12,
    textAlign: "center",
  },
  subtitle: {
    fontSize: 15,
    color: tokens.text.secondary,
    textAlign: "center",
    lineHeight: 22,
    paddingHorizontal: 8,
  },

  // ---------- TOGGLE (Aylık / Yıllık) ----------
  // Segmented control above the price card. Tapping a segment swaps the
  // card content without scroll jump. Active segment uses brand-pink fill;
  // inactive uses surfaceContainer for low contrast (selection is obvious).
  toggleRow: {
    flexDirection: "row",
    backgroundColor: tokens.bg.surfaceContainerLow,
    borderRadius: tokens.radius.full,
    padding: 4,
    marginBottom: tokens.spacing.sm,
    borderWidth: 1,
    borderColor: tokens.border.outlineVariant,
  },
  stackPlans: { flexDirection: "column", borderRadius: tokens.radius.lg, gap: 4 },
  toggleSegment: {
    flexGrow: 1,
    flexBasis: "auto",
    minHeight: 48,
    flexWrap: "wrap",
    paddingHorizontal: 8,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: tokens.radius.full,
    flexDirection: "row",
    gap: 8,
  },
  toggleSegmentDisabled: { opacity: 0.65 },
  unavailableText: {
    fontSize: 12,
    color: tokens.text.secondary,
    textAlign: "center",
  },
  toggleSegmentActive: {
    backgroundColor: tokens.brand.primary,
  },
  toggleSegmentText: {
    flexShrink: 1,
    textAlign: "center",
    fontSize: 14,
    fontWeight: tokens.weight.extrabold,
    color: tokens.text.secondary,
    letterSpacing: 0.3,
  },
  toggleSegmentTextActive: {
    color: tokens.brand.onPrimary,
  },
  discountBadge: {
    backgroundColor: tokens.brand.tertiary,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  discountBadgeText: {
    fontSize: 12,
    fontWeight: tokens.weight.black,
    color: tokens.brand.onTertiary,
    letterSpacing: 0.4,
  },

  // ---------- LAFLA PRO CARD ----------
  planCard: {
    backgroundColor: tokens.bg.surfaceContainerHigh,
    borderRadius: tokens.radius.lg,
    padding: 22,
    borderWidth: 1.5,
    borderColor: tokens.brand.primary,
    position: "relative",
    overflow: "hidden",
    marginBottom: tokens.spacing.md,
    // 2026-05-23 premium pass:
    // - borderWidth 2 → 1.5 (Apple HIG hairline)
    // - shadowOpacity 0.35 → 0.30 (more focused)
    // - shadowRadius 20 → 24 (softer, broader spread)
    // - shadowOffset 0,8 → 0,6 (less dramatic drop, more "floating")
    shadowColor: tokens.brand.primary,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.30,
    shadowRadius: 24,
    elevation: 8,
  },
  // Inner highlight — Apple buton bevel feel, üst kenarda 1px ışık
  // yansıması. Premium tactile depth (Linear / Notion seviyesi).
  planCardHighlight: {
    position: "absolute",
    top: 0,
    left: 1,
    right: 1,
    height: 1,
    backgroundColor: tokens.border.outline,
    borderTopLeftRadius: tokens.radius.lg,
    borderTopRightRadius: tokens.radius.lg,
  },
  planGlow: {
    position: "absolute",
    top: -80,
    right: -50,
    width: 240,
    height: 240,
    borderRadius: 120,
    backgroundColor: tokens.brand.primarySoft,
    opacity: 0.65,
  },
  planHeader: {
    flexWrap: "wrap",
    gap: 10,
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  planName: {
    color: tokens.text.primary,
    fontSize: 28,
    fontWeight: tokens.weight.black,
    letterSpacing: -0.5,
  },
  planEyebrow: {
    color: tokens.text.secondary,
    fontSize: 12,
    fontWeight: tokens.weight.medium,
    letterSpacing: 0.4,
    textTransform: "uppercase",
    marginTop: 2,
  },
  popularPill: {
    backgroundColor: tokens.brand.primary,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  popularPillText: {
    textAlign: "center",
    color: tokens.brand.onPrimary,
    fontSize: 12,
    fontWeight: tokens.weight.black,
    letterSpacing: 0.6,
  },
  priceRow: {
    flexDirection: "row",
    alignItems: "baseline",
  },
  planPrice: {
    flexShrink: 1,
    color: tokens.brand.primary,
    fontSize: 36,
    fontWeight: tokens.weight.black,
    letterSpacing: -0.8,
  },
  offerError: {
    marginTop: 12,
    color: tokens.text.primary,
    fontSize: 14,
    lineHeight: 20,
  },
  planPriceLocal: {
    color: tokens.text.secondary,
    fontSize: 14,
    fontWeight: tokens.weight.medium,
    marginTop: 2,
    marginBottom: 14,
  },
  trialPill: {
    alignSelf: "flex-start",
    backgroundColor: tokens.brand.tertiarySoft,
    borderWidth: 1,
    borderColor: tokens.brand.tertiary,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    marginBottom: 12,
  },
  trialPillText: {
    color: tokens.brand.tertiary,
    fontSize: 11,
    fontWeight: tokens.weight.black,
    letterSpacing: 0.4,
  },
  planReassurance: {
    color: tokens.text.secondary,
    fontSize: 13,
    fontWeight: tokens.weight.medium,
    lineHeight: 18,
  },

  // ---------- FEATURES ----------
  featureList: {
    gap: 12,
    paddingVertical: tokens.spacing.sm,
  },
  feature: {
    flexDirection: "row",
    gap: 14,
    alignItems: "center",
    backgroundColor: tokens.bg.surfaceContainer,
    borderRadius: tokens.radius.base,
    padding: 14,
    borderWidth: 1,
    borderColor: tokens.border.outlineVariant,
  },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: tokens.bg.surfaceContainerHigh,
    borderWidth: 1,
    borderColor: tokens.brand.primarySoft,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  iconCircleGlow: {
    position: "absolute",
    top: -4,
    left: -4,
    right: -4,
    bottom: -4,
    borderRadius: 26,
    backgroundColor: tokens.brand.primarySoft,
    opacity: 0.6,
  },
  iconEmoji: {
    fontSize: 20,
    // Bring the emoji above the glow layer.
    zIndex: 1,
  },
  featureCopy: {
    flex: 1,
  },
  featureTitle: {
    fontSize: 15,
    color: tokens.text.primary,
    fontWeight: tokens.weight.bold,
    marginBottom: 2,
  },
  featureSubtitle: {
    fontSize: 13,
    color: tokens.text.secondary,
    lineHeight: 18,
  },

  // ---------- SOCIAL PROOF ----------
  proofCard: {
    marginTop: tokens.spacing.md,
    marginBottom: tokens.spacing.sm,
    backgroundColor: tokens.bg.surfaceContainer,
    borderRadius: tokens.radius.base,
    paddingVertical: 18,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: tokens.brand.tertiarySoft,
  },
  proofRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  proofRowStacked: { flexDirection: "column", alignItems: "stretch", gap: 10 },
  proofStat: {
    flex: 1,
    alignItems: "center",
  },
  proofNumber: {
    color: tokens.text.primary,
    fontSize: 28,
    fontWeight: tokens.weight.black,
    letterSpacing: -0.5,
    lineHeight: 32,
  },
  proofNumberAccent: {
    color: tokens.brand.tertiary,
    fontSize: 28,
    fontWeight: tokens.weight.black,
    letterSpacing: -0.5,
    lineHeight: 32,
  },
  proofLabel: {
    color: tokens.text.secondary,
    fontSize: 11,
    fontWeight: tokens.weight.medium,
    letterSpacing: 0.3,
    marginTop: 2,
    textTransform: "lowercase",
  },
  proofDivider: {
    width: 1,
    height: 28,
    backgroundColor: tokens.border.outlineVariant,
  },
  proofDividerStacked: { width: "100%", height: 1 },
  proofCaption: {
    color: tokens.text.secondary,
    fontSize: 12,
    textAlign: "center",
    lineHeight: 16,
    fontStyle: "italic",
  },

  // ---------- CTA ----------
  cta: {
    paddingTop: 0,
    paddingBottom: tokens.spacing.md,
  },
  ctaButton: {
    minHeight: 52,
    backgroundColor: tokens.brand.primary,
    paddingVertical: 18,
    paddingHorizontal: 32,
    borderRadius: tokens.radius.full,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: tokens.brand.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.5,
    shadowRadius: 14,
    elevation: 6,
  },
  ctaButtonPressed: {
    opacity: 0.92,
    transform: [{ scale: 0.98 }],
  },
  ctaButtonDisabled: {
    opacity: 0.5,
  },
  ctaLabel: {
    textAlign: "center",
    color: tokens.brand.onPrimary,
    fontSize: 17,
    fontWeight: tokens.weight.extrabold,
    letterSpacing: 0.3,
  },

  // ---------- FOOTER ----------
  restoreBtn: {
    alignItems: "center",
    marginTop: tokens.spacing.sm,
    paddingVertical: 8,
  },
  restoreText: {
    color: tokens.text.secondary,
    fontSize: 13,
    fontWeight: tokens.weight.medium,
    textDecorationLine: "underline",
  },
  disclaimer: {
    color: tokens.text.tertiary,
    fontSize: 11,
    textAlign: "center",
    marginTop: 14,
    lineHeight: 16,
    paddingHorizontal: 4,
  },
  termsLinks: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    marginTop: 10,
  },
  termsLinksStacked: { flexDirection: "column", gap: 8 },
  termsLink: {
    color: tokens.text.secondary,
    fontSize: 12,
    fontWeight: tokens.weight.medium,
    textDecorationLine: "underline",
  },
  termsDot: {
    color: tokens.text.tertiary,
    fontSize: 12,
  },

  // 2026-05-26 — Anonymous user notice (above tier toggle).
  // Sade, alarmist olmayan; cyan/tertiary palet ile bilgilendirici tone.
  anonNotice: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: tokens.radius.base,
    backgroundColor: tokens.brand.tertiarySoft,
    borderWidth: 1,
    borderColor: tokens.brand.tertiary,
    marginBottom: tokens.spacing.sm,
  },
  anonNoticeBody: {
    flex: 1,
    gap: 4,
  },
  anonNoticeTitle: {
    color: tokens.text.primary,
    fontSize: 13,
    fontWeight: tokens.weight.extrabold,
    letterSpacing: 0.1,
  },
  anonNoticeText: {
    color: tokens.text.secondary,
    fontSize: 12,
    lineHeight: 17,
  },
  anonNoticeLink: {
    marginTop: 2,
    color: tokens.brand.tertiary,
    fontSize: 12,
    fontWeight: tokens.weight.extrabold,
    letterSpacing: 0.2,
    textDecorationLine: "underline",
  },
});
