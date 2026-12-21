import { act } from "react-test-renderer";
import ReviewScreen from "../../app/review";
import { t } from "../../lib/i18n";
import { recordVocabReview } from "../../lib/srs-vocab";
import { hasText, press, render } from "../../test-utils/rtr";

jest.mock("expo-router", () => ({ useRouter: () => ({}) }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: require("react-native").View }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("../../lib/tts", () => ({ speak: jest.fn(async () => true) }));
jest.mock("../../lib/analytics", () => ({ trackEvent: jest.fn(async () => {}) }));
jest.mock("../../lib/srs-vocab", () => ({
  ...jest.requireActual("../../lib/srs-vocab"),
  getDueVocab: async () => [
    { id: "1", word: "coffee", translation: "kahve" },
    { id: "2", word: "tea", translation: "çay" },
    { id: "3", word: "water", translation: "su" },
  ],
  recordVocabReview: jest.fn(async () => {}),
}));

it("scores revealed and incorrect answers as forgotten, then accepts a correct answer", async () => {
  const screen = await render(<ReviewScreen />);
  await press(screen, t("review.reveal"));
  expect(hasText(screen, "coffee")).toBe(true);
  expect(recordVocabReview).not.toHaveBeenCalled();
  await press(screen, t("common.continue"));
  for (const answer of ["juice", "water"]) {
    const input = screen.root.findAll((node) => node.props.accessibilityLabel === t("review.answer_label"))[0]!;
    expect(input.props.value).toBe("");
    await act(async () => input.props.onChangeText(answer));
    await press(screen, t("review.check"));
    expect(hasText(screen, answer)).toBe(true);
    await press(screen, t("common.continue"));
  }
  expect((recordVocabReview as jest.Mock).mock.calls).toEqual([
    ["1", "forgot"], ["2", "forgot"], ["3", "ok"],
  ]);
  expect(hasText(screen, t("review.done"))).toBe(true);
});
