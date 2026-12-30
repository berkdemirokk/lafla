import { act } from "react-test-renderer";
import Paywall from "../../app/paywall";
import { hydrateLocale, setLocale, t } from "../../lib/i18n";
import { getOffering, isLiveBilling, purchasePackage } from "../../lib/iap";
import { flush, hasLabel, isDisabled, press, render, texts } from "../../test-utils/rtr";

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), replace: jest.fn(), push: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => ({}),
}));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: require("react-native").View }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("react-native-reanimated", () => ({
  __esModule: true, default: { View: require("react-native").View },
  useSharedValue: (value: number) => require("react").useRef({ value }).current,
  useAnimatedStyle: (fn: () => unknown) => fn(), cancelAnimation: jest.fn(),
}));
jest.mock("../../components/Icon", () => ({ Icon: () => null }));
jest.mock("../../components/PaywallSuccessModal", () => ({ PaywallSuccessModal: () => null }));
jest.mock("../../lib/analytics", () => ({ trackEvent: async () => {} }));
jest.mock("../../lib/sentry", () => ({ addBreadcrumb: jest.fn() }));
jest.mock("../../lib/feedback", () => ({ hapticImpact: jest.fn(), hapticSuccess: jest.fn() }));
jest.mock("../../lib/iap", () => ({
  getOffering: jest.fn(), isLiveBilling: jest.fn(), purchasePackage: jest.fn(), restorePurchasesDetailed: jest.fn(),
}));
jest.mock("../../lib/useSession", () => ({ useSession: () => ({ session: { user: { id: "test" } } }) }));
jest.mock("../../lib/use-reduce-motion-preference", () => ({ useReduceMotionPreference: () => true }));
jest.mock("../../lib/scene-counts", () => ({ MODE_COUNT: 7, MODE_COUNT_DISPLAY: "7", SCENE_COUNT_DISPLAY: "971" }));

jest.setTimeout(30000);
const mockOffering = getOffering as jest.Mock;
const mockLive = isLiveBilling as jest.Mock;
const mockPurchase = purchasePackage as jest.Mock;
const monthly = { price: "$9.99", amount: 9.99, currency: "USD", trialDays: 0 };
const yearly = { price: "$89.99", amount: 89.99, currency: "USD", perMonth: "$7.50", trialDays: 0 };
let mounted: Awaited<ReturnType<typeof render>> | undefined;
beforeEach(async () => {
  await hydrateLocale(); await setLocale("en");
  jest.clearAllMocks();
  mockLive.mockResolvedValue(true);
  mockPurchase.mockResolvedValue({ ok: false, cancelled: true });
});
afterEach(async () => {
  if (mounted) await act(async () => mounted?.unmount());
  mounted = undefined;
});

it("shows loading until store prices arrive, then disables the missing plan", async () => {
  let resolve!: (v: unknown) => void;
  mockOffering.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
  const screen = mounted = await render(<Paywall />);
  await flush();
  expect(isDisabled(screen, t("common.loading"))).toBe(true);
  expect(hasLabel(screen, t("common.try_again"))).toBe(false);
  await act(async () => { resolve({ monthly, yearly: null }); });
  await flush();
  expect(isDisabled(screen, "Annual plan, unavailable")).toBe(true);
  expect(isDisabled(screen, t("paywall.monthly_plan"))).toBe(false);
  expect(hasLabel(screen, t("paywall.start_monthly"))).toBe(true);
  expect(mockPurchase).not.toHaveBeenCalled();
});

it("offers an inline retry after a store failure without trying a purchase", async () => {
  mockOffering.mockRejectedValueOnce(new Error("offline"));
  mockOffering.mockResolvedValueOnce({ monthly, yearly });
  const screen = mounted = await render(<Paywall />);
  await flush();
  expect(texts(screen)).toContain(t("paywall.alert.network_body"));
  await press(screen, t("common.try_again"));
  await flush();
  expect(mockOffering).toHaveBeenCalledTimes(2);
  expect(hasLabel(screen, t("paywall.start_yearly"))).toBe(true);
  expect(mockPurchase).not.toHaveBeenCalled();
});

it("puts the selected total and purchase action together before long benefit lists", async () => {
  mockOffering.mockResolvedValue({ monthly, yearly });
  const screen = mounted = await render(<Paywall />);
  await flush();
  const visible = texts(screen);
  const priceIndex = visible.indexOf("$89.99");
  const actionIndex = visible.indexOf(t("paywall.start_yearly"));
  const firstFeatureIndex = visible.indexOf(t("paywall.feature.modes_title", { modes: "7" }));
  expect(priceIndex).toBeGreaterThanOrEqual(0);
  expect(actionIndex).toBeGreaterThan(priceIndex);
  expect(actionIndex).toBeLessThan(firstFeatureIndex);
  expect(hasLabel(screen, t("paywall.restore"))).toBe(true);
  expect(visible.filter((value) => value === t("paywall.restore"))).toHaveLength(1);
});

it("recovers when billing initialization fails before the offer request", async () => {
  mockLive.mockRejectedValueOnce(new Error("billing unavailable"));
  mockOffering.mockResolvedValueOnce({ monthly, yearly });
  const screen = mounted = await render(<Paywall />);
  await flush();
  expect(texts(screen)).toContain(t("paywall.alert.network_body"));
  expect(mockOffering).not.toHaveBeenCalled();
  await press(screen, t("common.try_again"));
  await flush();
  expect(hasLabel(screen, t("paywall.start_yearly"))).toBe(true);
  expect(mockPurchase).not.toHaveBeenCalled();
});

it("shows the selected eligible trial with the post-trial price and ordinary wording for the other plan", async () => {
  mockOffering.mockResolvedValue({ monthly, yearly: { ...yearly, trialDays: 7 } });
  const screen = mounted = await render(<Paywall />);
  await flush();
  expect(hasLabel(screen, t("paywall.trial_cta", { days: "7" }))).toBe(true);
  expect(texts(screen)).toContain("After 7 free days, $89.99 is charged and the subscription renews annually unless canceled at least 24 hours before the trial or renewal ends. Manage or cancel in iOS Settings → Apple ID → Subscriptions.");
  await press(screen, t("paywall.monthly_plan"));
  expect(hasLabel(screen, t("paywall.start_monthly"))).toBe(true);
  expect(hasLabel(screen, t("paywall.trial_cta", { days: "7" }))).toBe(false);
  expect(mockPurchase).not.toHaveBeenCalled();
});
