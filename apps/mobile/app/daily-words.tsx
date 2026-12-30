// Daily 10 words — learn, then a quick multiple-choice check.
//
// 1. Learn: one card per word (English, Turkish, example, audio).
// 2. Check: Turkish prompt, four English choices, shuffled order.
// 3. Done: score, words go into the SRS review queue, streak counts.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import { Ionicons } from "@expo/vector-icons";

import { BackLabel } from "../components/BackLabel";
import { ThemedStatusBar } from "../components/ThemedStatusBar";
import { LearningProgress } from "../components/LearningProgress";
import { Button } from "../components/Button";
import { AsyncScreenState, type AsyncScreenStatus } from "../components/AsyncScreenState";
import { DailyWordsShareButton } from "../components/DailyWordsShareCard";
import { practice } from "../theme/practice";
import { tokens } from "../theme";
import { useTranslation } from "../lib/i18n";
import { speak } from "../lib/tts";
import { trackEvent } from "../lib/analytics";
import {
  completeTodayWords,
  getDistractorsFor,
  getTodayWords,
  type DailyWord,
} from "../lib/daily-words";
import { maybeRequestReview } from "../lib/review-prompt";

type Phase = "learn" | "check" | "done";

interface Question {
  word: DailyWord;
  options: string[];
}

function shuffle<T>(items: T[]): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export default function DailyWordsScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { width, fontScale } = useWindowDimensions();
  const stackHeader = width < 350 || fontScale >= 1.3;
  const [status, setStatus] = useState<AsyncScreenStatus>("loading");
  const [words, setWords] = useState<DailyWord[]>([]);
  const [phase, setPhase] = useState<Phase>("learn");
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [results, setResults] = useState<Array<{ key: string; correct: boolean }>>([]);
  const [correctCount, setCorrectCount] = useState(0);
  const [saving, setSaving] = useState(false);
  const reviewAsked = useRef(false);
  const finishing = useRef(false);
  const answered = useRef(false);
  const dayKeyRef = useRef<string | undefined>(undefined);

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const today = await getTodayWords();
      dayKeyRef.current = today.dayKey;
      setWords(today.words);
      if (today.completed) {
        setCorrectCount(today.correctCount ?? 0);
        setPhase("done");
      } else {
        setPhase("learn");
        setIdx(0);
        void trackEvent("daily_words_started", { total: today.words.length }).catch(() => {});
      }
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const questions = useMemo<Question[]>(
    () =>
      shuffle(words).map((word) => ({
        word,
        options: shuffle([word.word, ...getDistractorsFor(word)]),
      })),
    [words],
  );

  const current = words[idx];
  const question = questions[idx];

  const nextLearn = () => {
    void Haptics.selectionAsync().catch(() => {});
    if (idx + 1 >= words.length) {
      setPhase("check");
      setIdx(0);
    } else {
      setIdx(idx + 1);
    }
  };

  const choose = (option: string) => {
    if (!question || answered.current) return;
    answered.current = true;
    const correct = option === question.word.word;
    setPicked(option);
    AccessibilityInfo.announceForAccessibility(
      correct ? t("exercise.correct") : t("exercise.correct_answer", { answer: question.word.word }),
    );
    void Haptics.notificationAsync(
      correct
        ? Haptics.NotificationFeedbackType.Success
        : Haptics.NotificationFeedbackType.Error,
    ).catch(() => {});
    setResults((prev) => [...prev, { key: question.word.key, correct }]);
  };

  const finish = async (all: Array<{ key: string; correct: boolean }>) => {
    if (finishing.current) return;
    finishing.current = true;
    setSaving(true);
    try {
      const res = await completeTodayWords(all, new Date(), dayKeyRef.current);
      setStatus("ready");
      setCorrectCount(res.correctCount);
      setPhase("done");
      if (!res.alreadyCompleted && !reviewAsked.current && words.length > 0) {
        reviewAsked.current = true;
        const ratio = res.correctCount / words.length;
        setTimeout(() => void maybeRequestReview(ratio), 1200);
      }
    } catch {
      finishing.current = false;
      setStatus("error");
    } finally {
      setSaving(false);
    }
  };

  const nextCheck = () => {
    if (idx + 1 >= questions.length) {
      void finish(results);
    } else {
      setIdx(idx + 1);
      answered.current = false;
      setPicked(null);
    }
  };

  if (status !== "ready") {
    return (
      <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
        <ThemedStatusBar />
        <AsyncScreenState
          status={status}
          onRetry={() => {
            if (phase !== "check") return void load();
            setStatus("loading");
            void finish(results);
          }}
        />
      </SafeAreaView>
    );
  }

  const header = (
    <View style={styles.header}>
      <View testID="daily-words-header-row" style={[styles.headerRow, stackHeader && styles.headerStacked]}>
      <Pressable
        onPress={() => router.back()}
        style={styles.headerSide}
        hitSlop={12}
        accessibilityRole="button"
        accessibilityLabel={t("common.back")}
      >
        <BackLabel style={styles.backText}>{t("common.back")}</BackLabel>
      </Pressable>
      <Text accessibilityRole="header" style={[styles.headerTitle, stackHeader && styles.headerTitleStacked]}>
        {phase === "check" ? t("dailyWords.check_title") : t("dailyWords.title")}
      </Text>
      <Text style={styles.progress}>
        {phase === "done" ? "" : `${idx + 1} / ${words.length}`}
      </Text>
      </View>
      {phase !== "done" && words.length > 0 && (
        <LearningProgress label={t(phase === "learn" ? "dailyWords.learn_stage" : "dailyWords.check_stage")}
          detail={t("dailyWords.session_progress", { current: String((phase === "check" ? words.length : 0) + idx + 1), total: String(words.length * 2) })}
          current={(phase === "check" ? words.length : 0) + idx} total={words.length * 2} />
      )}
    </View>
  );

  if (words.length === 0) {
    return (
      <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
        <ThemedStatusBar />
        {header}
        <View style={styles.center}>
          <Text style={styles.doneTitle}>{t("dailyWords.empty_title")}</Text>
          <Text style={styles.doneSub}>{t("dailyWords.empty_body")}</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (phase === "done") {
    return (
      <SafeAreaView style={styles.safe} edges={["top", "bottom"]} testID="daily-words-done">
        <ThemedStatusBar />
        {header}
        <ScrollView contentContainerStyle={styles.doneWrap}>
          <View style={styles.doneBadge}><Ionicons name="checkmark" size={32} color={tokens.semantic.onSuccessContainer} /></View>
          <Text style={styles.doneTitle}>{t("dailyWords.done_title")}</Text>
          <Text style={styles.doneScore} accessibilityLiveRegion="polite">
            {t("dailyWords.done_score", {
              correct: String(correctCount),
              total: String(words.length),
            })}
          </Text>
          <Text style={styles.doneSub}>{t("dailyWords.done_body")}</Text>
          <LearningProgress label={t("dailyWords.review_score")} detail={t("dailyWords.done_score", { correct: String(correctCount), total: String(words.length) })} current={correctCount} total={words.length} />
          <Text accessibilityRole="header" style={styles.listHeading}>{t("dailyWords.review_list")}</Text>
          <View style={styles.wordList}>
            {words.map((w) => (
              <Pressable
                key={w.key}
                onPress={() => void speak(w.word).catch(() => {})}
                style={({ pressed }) => [styles.wordRow, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={[t("dailyWords.listen", { word: w.word }), w.translation].join(", ")}
              >
                <Text style={styles.wordRowEn}>{w.word}</Text>
                <Text style={styles.wordRowTr}>
                  {w.translation}
                </Text>
              </Pressable>
            ))}
          </View>
          <DailyWordsShareButton correct={correctCount} total={words.length} words={words} />
          <View style={styles.footerBtn}>
            <Button
              label={t("dailyWords.back_today")}
              onPress={() =>
                router.canGoBack() ? router.back() : router.replace("/today" as never)
              }
              practiceStyle
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (phase === "learn" && current) {
    return (
      <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
        <ThemedStatusBar />
        <ScrollView key={`learn-${idx}`} contentContainerStyle={styles.learnBody}>
          {header}
          <View style={styles.card} testID="daily-words-learn-card">
            <Text style={styles.levelPill}>{current.cefr}</Text>
            <Pressable
              style={{ maxWidth: "100%" }}
              onPress={() => void speak(current.word).catch(() => {})}
              accessibilityRole="button"
              accessibilityLabel={t("dailyWords.listen", { word: current.word })}
            >
              <View style={[styles.wordRowInline, stackHeader && styles.wordStack]}>
                <Text style={[styles.cardWord, stackHeader && styles.largeWord]}>{current.word}</Text>
                <Ionicons
                  name="volume-high"
                  size={26}
                  color={tokens.brand.primary}
                  accessibilityElementsHidden
                  importantForAccessibility="no"
                />
              </View>
            </Pressable>
            <Text style={styles.cardTr}>{current.translation}</Text>
            {current.example ? (
              <Pressable style={({ pressed }) => [styles.exampleBox, pressed && styles.pressed]}
                onPress={() => void speak(current.example!).catch(() => {})}
                accessibilityRole="button"
                accessibilityLabel={t("dailyWords.listen", { word: current.example }) + (current.exampleTr ? ", " + current.exampleTr : "")}>
                <View style={styles.exampleHeader}>
                  <Ionicons name="volume-high-outline" size={20} color={practice.lagoon} accessibilityElementsHidden />
                  <Text style={styles.exampleLabel}>{t("dailyWords.example_label")}</Text>
                </View>
                <Text style={styles.exampleEn}>{current.example}</Text>
                {current.exampleTr ? (
                  <Text style={styles.exampleTr}>{current.exampleTr}</Text>
                ) : null}
              </Pressable>
            ) : null}
          </View>
        </ScrollView>
        <View style={styles.learnFooter}>
          <Button
            label={
              idx + 1 >= words.length ? t("dailyWords.start_check") : t("dailyWords.next_word")
            }
            onPress={nextLearn}
            practiceStyle
            testID={idx + 1 >= words.length ? "daily-words-start-check" : "daily-words-next"}
          />
        </View>
      </SafeAreaView>
    );
  }

  if (!question) {
    return (
      <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
        <ThemedStatusBar />
        <AsyncScreenState status="error" onRetry={() => void load()} />
      </SafeAreaView>
    );
  }

  const isLast = idx + 1 >= questions.length;
  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <ThemedStatusBar />
      {header}
      <ScrollView key={`check-${idx}`} contentContainerStyle={styles.body}>
        <View style={styles.checkTop}>
        <View style={styles.questionCard}>
          <Text style={styles.questionHint}>{t("dailyWords.question_hint")}</Text>
          <Text style={styles.questionTr}>{question.word.translation}</Text>
        </View>
        <View style={styles.options}>
          {question.options.map((option, optionIdx) => {
            const isAnswer = option === question.word.word;
            const isPicked = option === picked;
            const showCorrect = Boolean(picked) && isAnswer;
            const showWrong = Boolean(picked) && isPicked && !isAnswer;
            return (
              <Pressable
                key={option}
                onPress={() => choose(option)}
                testID={`daily-words-option-${optionIdx}`}
                disabled={Boolean(picked)}
                style={({ pressed }) => [
                  styles.option,
                  showCorrect && styles.optionCorrect,
                  showWrong && styles.optionWrong,
                  picked && !showCorrect && !showWrong && styles.optionDim,
                  pressed && !picked && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel={showCorrect ? t("exercise.correct_answer", { answer: option }) : option}
                accessibilityState={{ disabled: Boolean(picked), selected: isPicked }}
              >
                <Text
                  style={[
                    styles.optionText,
                    showCorrect && styles.optionTextCorrect,
                    showWrong && styles.optionTextWrong,
                  ]}
                >
                  {option}
                </Text>
                {showCorrect || showWrong ? (
                  <Ionicons
                    name={showCorrect ? "checkmark-circle" : "close-circle"}
                    size={24}
                    color={showCorrect ? tokens.semantic.success : tokens.semantic.error}
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                  />
                ) : null}
              </Pressable>
            );
          })}
        </View>
        {picked && (
          <View style={[styles.feedback, picked === question.word.word ? styles.optionCorrect : styles.optionWrong]} accessibilityLiveRegion="polite">
            <Text style={[styles.feedbackTitle, picked === question.word.word ? styles.optionTextCorrect : styles.optionTextWrong]}>
              {picked === question.word.word ? t("exercise.correct") : t("exercise.correct_answer", { answer: question.word.word })}
            </Text>
            {question.word.example ? <Text style={styles.exampleEn}>{question.word.example}</Text> : null}
            <Pressable style={styles.feedbackListen} onPress={() => void speak(question.word.word).catch(() => {})}
              accessibilityRole="button" accessibilityLabel={t("dailyWords.listen", { word: question.word.word })}>
              <Ionicons name="volume-high" size={22} color={tokens.brand.primary} />
              <Text style={styles.listenText}>{t("dailyWords.listen", { word: question.word.word })}</Text>
            </Pressable>
          </View>
        )}
        </View>
        <Button
          label={isLast ? t("dailyWords.finish") : t("common.continue")}
          onPress={nextCheck}
          disabled={!picked || saving}
          loading={saving}
          practiceStyle
          testID={isLast ? "daily-words-finish" : "daily-words-continue"}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: tokens.bg.app },
  header: { paddingHorizontal: 20, paddingBottom: 12, gap: 12 },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 8,
    gap: 8,
    minHeight: 44,
  },
  headerStacked: { flexDirection: "column", alignItems: "stretch" },
  headerTitleStacked: { textAlign: "left" },
  headerSide: { flexShrink: 1, minWidth: 44, minHeight: 44, justifyContent: "center" },
  backText: {
    color: tokens.text.secondary,
    fontSize: 15,
    fontWeight: tokens.weight.semibold,
  },
  headerTitle: {
    textAlign: "center",
    flexShrink: 1,
    fontSize: 17,
    fontWeight: tokens.weight.bold,
    color: tokens.text.primary,
  },
  progress: {
    textAlign: "right",
    fontSize: 13,
    fontWeight: tokens.weight.bold,
    color: tokens.text.tertiary,
  },
  body: {
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 32,
    justifyContent: "space-between",
    gap: 20,
  },
  learnBody: { flexGrow: 1, paddingBottom: 12 },
  learnFooter: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    gap: 12,
  },
  card: {
    paddingHorizontal: 20,
    flexGrow: 1,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  levelPill: { ...practice.note, fontWeight: "600", color: practice.stage, backgroundColor: practice.mint, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 14 },
  wordRowInline: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, maxWidth: "100%" },
  wordStack: { flexDirection: "column", gap: 2 },
  cardWord: { flexShrink: 1, fontSize: 36, fontWeight: "700", color: practice.ink, textAlign: "center" },
  largeWord: { fontSize: 28 },
  cardTr: { ...practice.heading, color: practice.lagoon, textAlign: "center" },
  exampleHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  exampleLabel: { ...practice.note, flexShrink: 1, color: practice.lagoon, fontWeight: "600" },
  exampleBox: {
    backgroundColor: practice.paper,
    borderRadius: 18,
    marginTop: 12,
    padding: 16,
    minHeight: 44,
    alignSelf: "stretch",
    gap: 6,
  },
  exampleEn: {
    fontSize: 19,
    fontWeight: "500",
    color: tokens.text.primary,
    lineHeight: 26,
  },
  exampleTr: {
    fontSize: 14,
    color: tokens.text.secondary,
    lineHeight: 20,
  },
  questionCard: { paddingVertical: 16, alignItems: "center", gap: 10 },
  questionHint: { ...practice.note, fontWeight: "600" },
  questionTr: {
    fontSize: 28,
    fontWeight: tokens.weight.black,
    color: tokens.text.primary,
    textAlign: "center",
    fontFamily: tokens.font.display,
  },
  checkTop: { gap: 24 },
  options: { gap: 10 },
  option: {
    minHeight: 54,
    paddingVertical: 12,
    gap: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    borderRadius: tokens.radius.base,
    borderWidth: 1.5,
    borderColor: tokens.border.outline,
    backgroundColor: tokens.bg.surfaceContainer,
  },
  optionCorrect: {
    borderColor: tokens.semantic.success,
    backgroundColor: tokens.semantic.successContainer,
  },
  optionWrong: {
    borderColor: tokens.semantic.error,
    backgroundColor: tokens.semantic.errorContainer,
  },
  optionDim: { opacity: 0.6 },
  optionTextCorrect: { color: tokens.semantic.onSuccessContainer },
  optionTextWrong: { color: tokens.semantic.onErrorContainer },
  optionText: {
    flexShrink: 1,
    fontSize: 17,
    fontWeight: tokens.weight.semibold,
    color: tokens.text.primary,
  },
  pressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },
  doneWrap: {
    alignItems: "center",
    paddingHorizontal: 24,
    paddingTop: 32,
    paddingBottom: 48,
    gap: 10,
  },
  doneBadge: { width: 72, height: 72, borderRadius: 36, backgroundColor: tokens.semantic.successContainer, alignItems: "center", justifyContent: "center" },
  listHeading: { alignSelf: "stretch", fontSize: 18, fontWeight: tokens.weight.bold, color: tokens.text.primary, fontFamily: tokens.font.display, marginTop: 18 },
  feedback: { padding: 16, borderWidth: 1, borderRadius: tokens.radius.base, gap: 8 },
  feedbackTitle: { fontSize: 17, fontWeight: tokens.weight.bold },
  feedbackListen: { flexDirection: "row", gap: 10, alignItems: "center", minHeight: 44 },
  listenText: { color: tokens.brand.primary, fontWeight: tokens.weight.semibold, flexShrink: 1 },
  doneTitle: {
    fontSize: 26,
    fontWeight: tokens.weight.black,
    color: tokens.text.primary,
    textAlign: "center",
    fontFamily: tokens.font.display,
  },
  doneScore: {
    fontSize: 18,
    fontWeight: tokens.weight.bold,
    color: tokens.brand.tertiary,
  },
  doneSub: {
    fontSize: 15,
    color: tokens.text.secondary,
    textAlign: "center",
    lineHeight: 21,
  },
  wordList: { alignSelf: "stretch", marginTop: 16, gap: 8 },
  wordRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: tokens.radius.base,
    backgroundColor: tokens.bg.surfaceContainer,
  },
  wordRowEn: {
    flexShrink: 1,
    fontSize: 16,
    fontWeight: tokens.weight.bold,
    color: tokens.text.primary,
  },
  wordRowTr: {
    flexShrink: 1,
    fontSize: 14,
    color: tokens.text.secondary,
    textAlign: "right",
  },
  footerBtn: { alignSelf: "stretch", marginTop: 24 },
});
