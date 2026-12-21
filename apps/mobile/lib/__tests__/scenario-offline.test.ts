import AsyncStorage from "@react-native-async-storage/async-storage";
import { introMatchLesson_0_1 } from "../../data/intro-match-lesson";
import { lessonToScenario } from "../scenario";
import { modelAnswersForTurn } from "../roleplay-model";
import { evaluateRoleplayTurn } from "../engine";
import { averageRoleplayScores } from "../roleplay-assessment";
import { completeLesson } from "../srs";
import { getLocalProfile, getLessonState, getAllSkillMastery } from "../local-progress";
import { flushCloudProgressOutbox, getCloudProgressOutboxSize, watchPendingProgress } from "../cloud-progress-outbox";

let mockOnline = true;
const mockUser = { id: "offline-test" };
const mockUpsert = jest.fn(async (_table: string, _row: unknown) => ({
  error: mockOnline ? null : new Error("offline"),
}));
jest.mock("../sentry", () => ({ captureException: jest.fn() }));
jest.mock("../supabase", () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { user: mockUser } } }),
      getUser: async () => ({ data: { user: mockOnline ? mockUser : null } }),
    },
    from: (table: string) => ({ upsert: (row: unknown) => mockUpsert(table, row) }),
  },
}));

it("saves one intro result offline at message three and syncs once across two reconnects", async () => {
  await AsyncStorage.clear();
  jest.useFakeTimers();
  const scenario = lessonToScenario(introMatchLesson_0_1)!;
  const scores: number[] = [];
  for (const [i, turn] of scenario.scene.turns.entries()) {
    if (i === 2) mockOnline = false;
    if (turn.speaker !== "user") continue;
    const models = modelAnswersForTurn(turn);
    const answer = evaluateRoleplayTurn(turn.acceptable_patterns ?? [], models[0]!, models);
    expect(answer.matched).toBe(true);
    scores.push(answer.score);
  }
  expect(mockOnline).toBe(false);
  expect(scores).toHaveLength(2);
  const input = {
    lesson_id: scenario.id, skill_id: scenario.skill_id,
    accuracy: averageRoleplayScores(scores) / 100,
    exercises_completed: 1, completion_id: "intro-session",
  };
  const [result, retry] = await Promise.all([completeLesson(input), completeLesson(input)]);
  expect(retry).toEqual(result);
  expect(await getCloudProgressOutboxSize()).toBe(1);
  expect(mockUpsert).not.toHaveBeenCalled();
  const synced = jest.fn();
  const stop = watchPendingProgress(result.cloudProgressId!, synced);
  try {
    await jest.advanceTimersByTimeAsync(1000);
    expect(synced).not.toHaveBeenCalled();
    mockOnline = true;
    await jest.advanceTimersByTimeAsync(10000);
    expect(synced).toHaveBeenCalledTimes(1);
    mockOnline = false;
    await flushCloudProgressOutbox();
    mockOnline = true;
    await Promise.all([flushCloudProgressOutbox(), flushCloudProgressOutbox()]);
    expect(await getCloudProgressOutboxSize()).toBe(0);
    expect(mockUpsert.mock.calls).toEqual([
      ["lesson_state", expect.objectContaining({ lesson_id: scenario.id, total_attempts: 1 })],
      ["skill_mastery", expect.objectContaining({ skill_id: scenario.skill_id, lessons_completed: 1 })],
    ]);
    expect((await getLocalProfile()).total_xp).toBe(Math.round(20 + input.accuracy * 30));
    expect((await getLessonState(scenario.id))?.total_attempts).toBe(1);
    expect((await getAllSkillMastery())[scenario.skill_id]?.lessons_completed).toBe(1);
  } finally {
    stop();
    jest.useRealTimers();
  }
});
