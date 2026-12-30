import { prependReaction, roleplayReaction } from "../roleplay-branching";

describe("bounded roleplay branching", () => {
  it("returns distinct response families for goal, close, and retry bands", () => {
    const input = "Could I have a coffee please";
    expect(roleplayReaction(100, input)).toMatch(/Got it|Nice|Perfect/);
    expect(roleplayReaction(50, input)).toMatch(/Hmm|follow/);
    expect(roleplayReaction(20, input)).toMatch(/off-topic|caught|not quite/);
  });

  it("is deterministic and silent for empty/unassessed input", () => {
    expect(roleplayReaction(100, "same answer")).toBe(
      roleplayReaction(100, "same answer"),
    );
    expect(roleplayReaction(0, "")).toBeNull();
  });
});

it("keeps a matching acknowledgement only once without rewriting the script", () => {
  for (const line of ["Got it. Any milk?", "got it, thanks", "Got it!"]) {
    expect(prependReaction("Got it.", line)).toBe(line);
  }
  expect(prependReaction("Nice.", "Nicely done!")).toBe("Nice. Nicely done!");
  expect(prependReaction("Got it.", "Any milk?")).toBe("Got it. Any milk?");
});
