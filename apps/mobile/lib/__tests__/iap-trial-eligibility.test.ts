import { getOffering } from "../iap";

const mockGetOfferings = jest.fn();
const mockEligibility = jest.fn();
jest.mock("expo-constants", () => ({ expoConfig: { extra: { revenuecatIosKey: "appl_test_key" } } }));
jest.mock("react-native-purchases", () => ({
  __esModule: true,
  default: {
    configure: jest.fn(),
    getOfferings: (...args: unknown[]) => mockGetOfferings(...args),
    checkTrialOrIntroductoryPriceEligibility: (...args: unknown[]) => mockEligibility(...args),
    INTRO_ELIGIBILITY_STATUS: { INTRO_ELIGIBILITY_STATUS_ELIGIBLE: 2 },
  },
}));
jest.mock("../sentry", () => ({ captureException: jest.fn(), captureMessage: jest.fn() }));
jest.mock("../supabase", () => ({ isSupabaseConfigured: false, supabase: null }));

const trial = { price: 0, periodUnit: "WEEK", periodNumberOfUnits: 1, cycles: 1 };
function setProducts(monthlyIntro: unknown = trial, yearlyIntro: unknown = trial) {
  mockGetOfferings.mockResolvedValue({ current: {
    monthly: { product: { identifier: "monthly", price: 9.99, priceString: "$9.99", currencyCode: "USD", introPrice: monthlyIntro } },
    annual: { product: { identifier: "yearly", price: 99, priceString: "$99.00", currencyCode: "USD", introPrice: yearlyIntro } },
  } });
}
beforeEach(() => { jest.clearAllMocks(); setProducts(); });

it("exposes a free trial only for the verified eligible product, not unknown or ineligible plans", async () => {
  mockEligibility.mockResolvedValue({ monthly: { status: 0 }, yearly: { status: 2 } });
  const offers = await getOffering();
  expect(mockEligibility).toHaveBeenCalledWith(["monthly", "yearly"]);
  expect(offers?.monthly?.trialDays).toBeUndefined();
  expect(offers?.yearly?.trialDays).toBe(7);
  mockEligibility.mockResolvedValue({ monthly: { status: 1 }, yearly: { status: 3 } });
  const unavailable = await getOffering();
  expect(unavailable?.monthly?.trialDays).toBeUndefined();
  expect(unavailable?.yearly?.trialDays).toBeUndefined();
});
it("never interprets a missing or non-zero intro price as free", async () => {
  setProducts({ periodUnit: "WEEK", periodNumberOfUnits: 1 }, { ...trial, price: 1.99 });
  mockEligibility.mockResolvedValue({ monthly: { status: 2 }, yearly: { status: 2 } });
  const offers = await getOffering();
  expect(offers?.monthly?.trialDays).toBeUndefined();
  expect(offers?.yearly?.trialDays).toBeUndefined();
  expect(mockEligibility).not.toHaveBeenCalled();
});
it("retains normal prices if trial eligibility cannot be checked", async () => {
  mockEligibility.mockRejectedValue(new Error("Store offline"));
  const offers = await getOffering();
  expect(offers?.monthly?.price).toBe("$9.99");
  expect(offers?.yearly?.price).toBe("$99.00");
  expect(offers?.monthly?.trialDays).toBeUndefined();
  expect(offers?.yearly?.trialDays).toBeUndefined();
});
