import { useEffect, useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  parseReaderPattern,
  patternOpacity,
  PATTERN_WEIGHTS,
  PLAIN_PAGE,
  PREFERENCE_PATTERN,
  READER_PATTERNS,
  type ReaderPattern,
} from "@logoshome/bible";
import { readerTiles } from "../../../packages/bible/assets/reader";
import { t } from "@logoshome/shared";
import { useLocale } from "./locale";

export function useReaderPattern() {
  const [selected, setSelected] = useState<ReaderPattern>();
  useEffect(() => {
    void AsyncStorage.getItem(PREFERENCE_PATTERN)
      .then((saved) => setSelected((current) => current ?? parseReaderPattern(saved)))
      .catch(() => {
        /* Keep the plain page if storage is unavailable. */
      });
  }, []);
  function change(value: ReaderPattern) {
    setSelected(value);
    void AsyncStorage.setItem(PREFERENCE_PATTERN, JSON.stringify(value)).catch(() => {});
  }
  return { pattern: selected ?? PLAIN_PAGE, change };
}

type Props = { pattern: ReaderPattern; night: boolean };
export function PaperLayer({ pattern, night, thumbnail = false }: Props & { thumbnail?: boolean }) {
  if (pattern.id === "none") return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Image
        source={readerTiles[pattern.id]}
        accessible={false}
        resizeMode="repeat"
        style={{
          width: "100%",
          height: "100%",
          opacity: thumbnail ? 0.52 : patternOpacity(pattern, night),
          tintColor: night ? "#d2dfed" : undefined,
        }}
      />
    </View>
  );
}

export function PaperSettings({
  pattern,
  change,
  night,
  backgroundColor,
}: Props & ReturnType<typeof useReaderPattern> & { backgroundColor: string }) {
  const { locale } = useLocale();
  return (
    <View>
      <Text style={s.label}>{t(locale, "reader.pattern")}</Text>
      <View style={s.grid}>
        {READER_PATTERNS.map((id) => {
          const selected = pattern.id === id;
          return (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              testID={"reader-pattern-" + id}
              style={s.option}
              onPress={() => change({ ...pattern, id })}
            >
              <View style={[s.tile, { backgroundColor }, selected && s.chosen]}>
                <PaperLayer pattern={{ ...pattern, id }} night={night} thumbnail />
                {selected && (
                  <Text style={s.tick} accessible={false}>
                    ✓
                  </Text>
                )}
              </View>
              <Text style={[s.text, selected && s.active]}>
                {t(locale, "reader.pattern." + id)}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={s.weights}>
        <Text style={s.label}>{t(locale, "reader.pattern.weight")}</Text>
        {PATTERN_WEIGHTS.map((weight) => {
          const disabled = pattern.id === "none";
          const selected = weight === pattern.weight;
          return (
            <Pressable
              key={weight}
              accessibilityRole="button"
              accessibilityState={{ disabled, selected }}
              disabled={disabled}
              onPress={() => change({ ...pattern, weight })}
              style={[s.weight, selected && !disabled && s.fill, disabled && s.disabled]}
            >
              <Text style={[s.text, selected && !disabled && s.white]}>
                {t(locale, "reader.pattern." + weight)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
const s = StyleSheet.create({
  label: { fontSize: 14, color: "#526963", fontWeight: "600", marginVertical: 8 },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 10 },
  option: { width: "31%", gap: 4 },
  tile: {
    height: 52,
    borderRadius: 12,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#d2d5ce",
  },
  chosen: { borderWidth: 2, borderColor: "#0f6b5c" },
  text: { fontSize: 14, color: "#1c2b2a", textAlign: "center" },
  active: { color: "#0f6b5c", fontWeight: "700" },
  tick: {
    alignSelf: "flex-end",
    color: "white",
    backgroundColor: "#0f6b5c",
    borderRadius: 10,
    margin: 4,
    overflow: "hidden",
    width: 20,
    lineHeight: 20,
    textAlign: "center",
  },
  weights: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
    marginVertical: 14,
  },
  weight: {
    minHeight: 44,
    minWidth: 44,
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: 6,
    borderRadius: 12,
    backgroundColor: "#e8e2d4",
  },
  fill: { backgroundColor: "#0f6b5c" },
  white: { color: "white" },
  disabled: { opacity: 0.48 },
});
