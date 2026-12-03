// ListenAndTranscribe — user listens to English audio, types what they heard.
// Cyber-Electric theme. Two states: input → submitted.
// Replay capped at 3. trHint surfaces only after the 2nd replay (subtle nudge).

import { useEffect, useRef, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet } from "react-native";
import { Button } from "../Button";
import { tokens } from "../../theme";
import { Ionicons } from "@expo/vector-icons";
import { hapticForScore, hapticSelection } from "../../lib/feedback";
import { matchPhrase, type ExerciseResult } from "../../lib/engine";
import { speak } from "../../lib/tts";
import { useTranslation } from "../../lib/i18n";

interface Props {
  sentence: string;
  acceptedVariants?: string[];
  trHint?: string;
  onComplete: (result: ExerciseResult) => void;
  /** 2026-05-25 (B-SCN-15) — Opt-in skip kapısı. Placement gibi flow'larda
   *  TTS/audio çalışmazsa veya kullanıcı dinleme istemiyorsa stuck kalmadan
   *  çıkabilir. Lesson akışında verilmez → buton görünmez (geri uyumluluk). */
  onSkip?: () => void;
}

const MAX_PLAYS = 3;

export function ListenAndTranscribe({
  sentence,
  acceptedVariants,
  trHint,
  onComplete,
  onSkip,
}: Props) {
  const { t, locale } = useTranslation();
  const [input, setInput] = useState("");
  const [result, setResult] = useState<ExerciseResult | null>(null);
  const [playCount, setPlayCount] = useState(0);
  const [audioPending, setAudioPending] = useState(false);
  const [audioError, setAudioError] = useState(false);
  const didAutoPlay = useRef(false);
  const playRequestRef = useRef(false);
  const mountedRef = useRef(true);
  // 2026-05-26 (P1 audit fix) — double-tap guard. setResult commit'ten
  // önce ikinci tap evaluate'i tekrar çalıştırıp hapticForScore'u iki
  // kez tetikliyordu.
  const submittedRef = useRef(false);

  useEffect(() => () => {
    mountedRef.current = false;
  }, []);

  // Auto-play on mount after 400ms delay. The initial play doesn't count
  // against the user's 3 replays — only manual taps do.
  useEffect(() => {
    if (didAutoPlay.current) return;
    didAutoPlay.current = true;
    const timer = setTimeout(() => {
      playRequestRef.current = true;
      setAudioPending(true);
      void speak(sentence)
        .then((started) => {
          if (mountedRef.current) setAudioError(!started);
        })
        .catch(() => {
          if (mountedRef.current) setAudioError(true);
        })
        .finally(() => {
          playRequestRef.current = false;
          if (mountedRef.current) setAudioPending(false);
        });
    }, 400);
    return () => clearTimeout(timer);
  }, [sentence]);

  const playable = playCount < MAX_PLAYS;

  const onReplay = async () => {
    if (!playable || result || playRequestRef.current) return;
    playRequestRef.current = true;
    setAudioPending(true);
    setAudioError(false);
    hapticSelection();
    try {
      const started = await speak(sentence);
      if (mountedRef.current) {
        if (started) {
          setPlayCount((c) => c + 1);
        } else {
          setAudioError(true);
        }
      }
    } catch {
      if (mountedRef.current) setAudioError(true);
    } finally {
      playRequestRef.current = false;
      if (mountedRef.current) setAudioPending(false);
    }
  };

  const submit = () => {
    if (!input.trim() || submittedRef.current) return;
    // 2026-05-25 (B-SCN-22) — Lesson author audio_text/sentence boş bıraktıysa
    // ve acceptedVariants da boş geliyorsa matchPhrase candidates.length === 0
    // branch'ine düşüp 0 puan veriyordu. Kullanıcıya anlamlı geri dön.
    if (!sentence.trim() && (!acceptedVariants || acceptedVariants.every((v) => !v.trim()))) {
      submittedRef.current = true;
      setResult({
        exercise_id: "listen_transcribe",
        exercise_type: "listen_transcribe",
        correct: false,
        score: 0,
        feedback: t("exercise.not_ready"),
      });
      return;
    }
    submittedRef.current = true;
    const match = matchPhrase({
      user_text: input,
      canonical: sentence,
      accepted_variants: acceptedVariants ?? [],
    });
    const score = Math.round(match.similarity * 100);
    const correct = match.similarity >= 0.75;
    const r: ExerciseResult = {
      exercise_id: "listen_transcribe",
      exercise_type: "listen_transcribe",
      correct,
      score,
      feedback: correct
        ? t("exercise.listen.correct", { sentence })
        : t("exercise.correct_answer_quoted", { answer: sentence }),
    };
    setResult(r);
    hapticForScore(r.score);
  };

  const replayLabel = playable
    ? t("exercise.listen.replay", {
        count: String(playCount),
        max: String(MAX_PLAYS),
      })
    : t("exercise.listen.no_more");

  // Show trHint only after 2nd replay, and only while still answering.
  const showHint = !result && !!trHint && playCount >= 2;

  return (
    <View style={styles.container}>
      <Text style={styles.prompt}>{t("exercise.listen_transcribe.title")}</Text>

      <View style={styles.speakerBlock}>
        <Pressable
          onPress={() => void onReplay()}
          disabled={!playable || !!result || audioPending}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={t("exercise.listen_sentence")}
          accessibilityState={{
            disabled: !playable || Boolean(result) || audioPending,
            busy: audioPending,
          }}
          style={({ pressed }) => [
            styles.speakerBtn,
            !playable && styles.speakerBtnDim,
            pressed && playable && styles.speakerBtnPressed,
          ]}
        >
          <Ionicons name="volume-high" size={48} color={tokens.brand.tertiary} />
        </Pressable>
        <Text
          style={[styles.replayLabel, !playable && styles.replayLabelDim]}
        >
          {audioPending ? t("exercise.audio_preparing") : replayLabel}
        </Text>
        {audioError && !result && (
          <Text
            selectable
            accessibilityRole="alert"
            style={styles.audioError}
          >
            {t("exercise.audio_unavailable")}
          </Text>
        )}
      </View>

      <TextInput
        style={[
          styles.input,
          result && (result.correct ? styles.inputOk : styles.inputMiss),
        ]}
        placeholder={t("exercise.listen_transcribe.placeholder")}
        placeholderTextColor={tokens.text.secondary}
        value={input}
        onChangeText={setInput}
        multiline
        editable={!result}
        autoCapitalize="sentences"
        autoCorrect={false}
        accessibilityLabel={t("exercise.listen_transcribe.answer_label")}
      />

      {result && (
        <View
          style={[
            styles.feedback,
            result.correct ? styles.feedbackOk : styles.feedbackMiss,
          ]}
        >
          <Text style={styles.feedbackTitle}>
            {result.correct
              ? `✓ ${result.score}/100`
              : `✗ ${result.score}/100`}
          </Text>
          <Text style={styles.feedbackAnswerLabel}>{t("exercise.correct_answer_label")}</Text>
          <Text style={styles.feedbackAnswer}>{sentence}</Text>
        </View>
      )}

      {showHint && (
        <Text style={styles.hint}>
          💡 {locale === "tr" ? trHint : t("learning.hint_fallback_en")}
        </Text>
      )}

      {/* 2026-05-25 (B-SCN-15) — Skip kapısı. Sadece parent onSkip verdiyse
          ve henüz cevap göndermediyse (graded sonrası skip mantıksız) görünür.
          Placement flow için escape hatch. */}
      {onSkip && !result && (
        <Pressable
          onPress={() => {
            hapticSelection();
            onSkip();
          }}
          style={({ pressed }) => [
            styles.skipBtn,
            pressed && styles.skipBtnPressed,
          ]}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t("exercise.skip_label")}
        >
          <Text style={styles.skipBtnText}>{t("exercise.skip_cta")}</Text>
        </Pressable>
      )}

      <View style={styles.footer}>
        <Button
          label={result ? `${t("common.continue")} →` : t("exercise.check")}
          onPress={result ? () => onComplete(result) : submit}
          disabled={!result && !input.trim()}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  prompt: {
    fontSize: 14,
    color: tokens.text.secondary,
    textTransform: "uppercase",
    letterSpacing: 1.5,
    fontWeight: tokens.weight.bold,
    marginBottom: tokens.spacing.md,
  },
  speakerBlock: {
    alignItems: "center",
    justifyContent: "center",
    marginVertical: tokens.spacing.lg,
    gap: tokens.spacing.sm,
  },
  speakerBtn: {
    width: 112,
    height: 112,
    borderRadius: 56,
    backgroundColor: tokens.brand.tertiarySoft,
    borderWidth: 2,
    borderColor: tokens.brand.tertiary,
    alignItems: "center",
    justifyContent: "center",
  },
  speakerBtnPressed: {
    opacity: 0.75,
    transform: [{ scale: 0.96 }],
  },
  speakerBtnDim: {
    opacity: 0.35,
  },
  replayLabel: {
    fontSize: 14,
    color: tokens.text.secondary,
    fontWeight: tokens.weight.semibold,
  },
  replayLabelDim: {
    color: tokens.text.tertiary,
  },
  audioError: {
    color: tokens.semantic.error,
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
    maxWidth: 280,
  },
  input: {
    backgroundColor: tokens.bg.surfaceContainerLowest,
    borderWidth: 2,
    borderColor: tokens.bg.surfaceContainerHigh,
    borderRadius: tokens.radius.base,
    padding: tokens.spacing.md,
    color: tokens.text.primary,
    fontSize: 17,
    minHeight: 110,
    textAlignVertical: "top",
  },
  inputOk: { borderColor: tokens.semantic.success },
  inputMiss: { borderColor: tokens.semantic.error },
  feedback: {
    marginTop: tokens.spacing.md,
    padding: tokens.spacing.md,
    borderRadius: tokens.radius.base,
    borderWidth: 1,
  },
  feedbackOk: {
    backgroundColor: tokens.semantic.successContainer,
    borderColor: tokens.semantic.success,
  },
  feedbackMiss: {
    backgroundColor: tokens.semantic.errorContainer,
    borderColor: tokens.semantic.error,
  },
  feedbackTitle: {
    color: tokens.text.primary,
    fontWeight: tokens.weight.extrabold,
    fontSize: 18,
    marginBottom: 4,
  },
  feedbackAnswerLabel: {
    color: tokens.text.secondary,
    fontSize: 12,
    textTransform: "uppercase",
    letterSpacing: 1,
    fontWeight: tokens.weight.bold,
    marginTop: 4,
  },
  feedbackAnswer: {
    color: tokens.text.primary,
    fontSize: 15,
    fontWeight: tokens.weight.semibold,
    lineHeight: 20,
  },
  hint: {
    color: tokens.text.secondary,
    fontSize: 14,
    marginTop: tokens.spacing.md,
  },
  // Skip button — küçük, tertiary tonda. Yalnızca onSkip prop'u verildiyse.
  skipBtn: {
    marginTop: tokens.spacing.md,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: tokens.radius.full,
    alignSelf: "center",
    backgroundColor: "transparent",
    borderWidth: 1,
    borderColor: tokens.border.outline,
  },
  skipBtnPressed: {
    opacity: 0.6,
  },
  skipBtnText: {
    fontSize: 13,
    color: tokens.text.secondary,
    fontWeight: tokens.weight.semibold,
    letterSpacing: 0.2,
  },
  footer: {
    marginTop: "auto",
    paddingTop: tokens.spacing.md,
  },
});
