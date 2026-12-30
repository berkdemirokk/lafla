import { Text } from "react-native";
import { useEffect } from "react";
import { act } from "react-test-renderer";
import { ScenarioAccess } from "../../components/ScenarioAccess";
import { shouldGatePaywall } from "../../lib/free-tier";
import { t } from "../../lib/i18n";
import { render, flush, hasText, press } from "../../test-utils/rtr";

const mockReplace = jest.fn();
const mockRouter = { replace: mockReplace, back: jest.fn() };
const mockMounted = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: require("react-native").View }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("../../lib/free-tier", () => ({ shouldGatePaywall: jest.fn() }));
jest.mock("../../lib/analytics", () => ({ trackEvent: jest.fn(async () => {}) }));
const gate = shouldGatePaywall as jest.Mock;
function Exercise() { useEffect(() => { mockMounted(); }, []); return <Text>lesson body</Text>; }
beforeEach(() => jest.clearAllMocks());
it("does not mount or start the lesson before access resolves; a gated result redirects without mounting", async () => {
  let resolve!: (value: boolean) => void;
  gate.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  const r = await render(<ScenarioAccess scenarioId="s1"><Exercise /></ScenarioAccess>);
  expect(mockMounted).not.toHaveBeenCalled();
  expect(hasText(r, "lesson body")).toBe(false);
  await act(async () => resolve(true));
  expect(mockReplace).toHaveBeenCalledWith("/paywall?from=quota");
  expect(mockMounted).not.toHaveBeenCalled();
  await act(async () => r.unmount());
});
it("offers a retry on unexpected check failure and mounts only when the check allows access", async () => {
  gate.mockRejectedValueOnce(new Error("failed")).mockResolvedValueOnce(false);
  const r = await render(<ScenarioAccess scenarioId="s2"><Exercise /></ScenarioAccess>);
  await flush();
  expect(mockMounted).not.toHaveBeenCalled();
  await press(r, t("common.try_again"));
  await flush();
  expect(hasText(r, "lesson body")).toBe(true);
  expect(mockMounted).toHaveBeenCalledTimes(1);
  expect(mockReplace).not.toHaveBeenCalled();
  await act(async () => r.unmount());
});
