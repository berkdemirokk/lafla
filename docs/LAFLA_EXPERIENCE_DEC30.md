# Lafla — practice experience quality candidate

## Product direction
Lafla is a practical English rehearsal studio for Turkish speakers, not a gamified language course clone. Its existing scene library, Turkish contrastive explanations and local spaced vocabulary are strengths. The quality bar is a learner seeing their next real-life speaking goal, progressing through preparation and conversation without losing orientation, getting a concrete correction they can hear and repeat, then reinforcing words.

Benchmark (official product-description references, not hands-on competitor or iPhone testing):
- Speak: https://www.speak.com/ — teaches phrases, rehearses them, and applies them in conversation; feedback targets natural language. https://help.speak.com/en/articles/11565779-what-are-made-for-you-custom-lessons — targeted mistakes and takeaways. Lafla now makes daily-plan progress, stage, and takeaway visible; truly adaptive conversation personalization remains a separate capability gap.
- ELSA: https://elsaspeak.com/en/speech-analyzer — actionable pronunciation, intonation, fluency, grammar and vocabulary feedback. Lafla should not claim equivalent phonetic accuracy without calibrated device trials. This candidate focuses on one understandable correction, playback and repetition.
- Lafla listing: https://apps.apple.com/tr/app/id6769138297 — advertised real scenarios, Turkish-tailored feedback, adaptive plan and daily practice; this candidate makes those existing strengths easier to discover.

## Screen decisions and acceptance
- Today: real completed/total and remaining plan estimate, restrained surface and speaking CTA. Daily words, then clearly separate practice tools rather than competing with the speaking action. Errors keep retry/feed; complete plan keeps tools reachable.
- Scenario: the current scene title and labelled phase track replace anonymous dots. Entry cannot start audio or an exercise before the existing access decision. Intro bypass retained; an unexpected failure offers retry. Result foregrounds actionable correction/audio and per-turn examples before CEFR stats; no invented or exaggerated scores and no promise that answers are saved before save status confirms it.
- Daily words: a single progress track spans learn and recall; active recall includes explicit correction/example and replay even for a wrong answer. Results present actual recall accuracy and the review list. No changes to scoring, SRS or quota policies.
- Freechat: block composer and stale quota display during entitlement/local usage hydration; retain serialized turn reservation.

## Physical acceptance still required
Use an authorized device build: small-screen and large text, VoiceOver, both color schemes and languages. Open Today and confirm next real scene, finish one scene and verify plan progress; confirm no playback before quota resolution, test intro and free quota using fixtures, listen to correction with ringer/speech enabled, complete word learn/recall and reopen Review. Check app interruption, mic permission, audio routing, stale login and paywall separately. Capture actual device before/after screenshots. No real billing, backend writes or release were performed in this candidate.

## Remaining quality backlog
1. Benchmark spoken-response latency and interruption handling on real iPhones; no calibrated speech or accent-quality comparison yet.
2. Validate goal completion against human bilingual linguistic review; measure repeated unaided performance and retention with consented cohorts.
3. Independently verify entitlement changes between sign-in/refresh and active sessions; local access check is not a server authorization boundary.
4. Investigate durable placement progress across write errors and process termination, separately from protected reads in prior round.
5. Test native pixel layout (compact, large Dynamic Type, VoiceOver, dark theme), then refine editorial scene cover art on device rather than simulated designs.
6. Verify commercial funnel with actual App Store metrics; this branch is not proof of download uplift or category leadership.

## Apple HIG checks
Apple https://developer.apple.com/design/human-interface-guidelines/accessibility and https://developer.apple.com/design/human-interface-guidelines/typography: keep the native back convention, safe areas, descriptive accessibility labels, explicit non-color correction text, 44-point targets and flexible text. Primary navigation labels use system text; brand display remains on editorial headings. The daily words / Today renderer uses narrow 320-point width and simulated 225% font scale; this specifically checks the adaptive layout branch, not physical pixel fit. Scenario header stacks under the same conditions. Decorative Today entry transitions and scenario phase/setup/pulse/confetti respect the reduced-motion preference. Do not claim Apple accessibility labels or Liquid Glass parity until physical inspection.
