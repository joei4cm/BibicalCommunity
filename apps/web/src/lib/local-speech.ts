import { cleanTranscript, speechHints, speechMono } from "./mandarin";
import { speechSegments, recognizeSegments, type SpeechProgress } from "./speech-segments";
import { nativePlatform } from "./call-alerts";
import { callAudio } from "./call-output";

// Do not fall back to a microphone or a remote Web Speech provider.
type Recognition = {
  processLocally: boolean;
  lang: string;
  continuous: boolean;
  phrases?: unknown[];
  start: (track: MediaStreamTrack) => void;
  stop: () => void;
  abort: () => void;
  onresult: (event: {
    results: {
      [n: number]: { isFinal: boolean; [n: number]: { transcript: string } };
      length: number;
    };
  }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
};
type Options = { langs: string[]; processLocally: true };
type Engine = {
  new (): Recognition;
  available: (options: Options) => Promise<string>;
  install?: (options: Options) => Promise<boolean>;
};
function engine() {
  const w = window as unknown as { SpeechRecognition?: Engine; webkitSpeechRecognition?: Engine };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export function speechLanguage(locale: string) {
  return locale.startsWith("zh") ? "zh-CN" : locale.startsWith("ja") ? "ja-JP" : "en-US";
}

export async function installSpeech(lang: string) {
  return engine()?.install?.({ langs: [lang], processLocally: true });
}

export function pcmBase64(input: Float32Array) {
  const pcm = new DataView(new ArrayBuffer(input.length * 2));
  for (let i = 0; i < input.length; i++)
    pcm.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, input[i]!)) * 32767), true);
  const bytes = new Uint8Array(pcm.buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

export async function transcribeVoice(
  src: string,
  lang: string,
  signal: AbortSignal,
  progress: (value: SpeechProgress) => void = () => {},
  previous: string[] = [],
): Promise<string> {
  if (!src.startsWith("blob:")) throw new Error("speechUnavailable");
  const native = nativePlatform();
  const Engine = engine();
  if (!native) {
    if (!Engine?.available) throw new Error("speechUnavailable");
    const status = await Engine.available({ langs: [lang], processLocally: true });
    if (status === "downloadable" && Engine.install) throw new Error("speechInstall");
    if (status !== "available") throw new Error("speechUnavailable");
  }
  const decoder = new OfflineAudioContext(1, 1, 16000);
  const audio = await decoder.decodeAudioData(await (await fetch(src, { signal })).arrayBuffer());
  signal.throwIfAborted();
  if (audio.duration > 301) throw new Error("speechLong");
  const samples = speechMono(audio);
  const phrases = speechHints(lang);
  const segments = speechSegments(samples);
  if (native) {
    const { plugin } = await callAudio();
    signal.throwIfAborted();
    const cancel = () => void plugin.cancelTranscription().catch(() => {});
    signal.addEventListener("abort", cancel, { once: true });
    try {
      return await recognizeSegments(
        segments,
        signal,
        async (part) =>
          cleanTranscript(
            (await plugin.transcribe({ lang, phrases, pcm: pcmBase64(part) })).text,
            lang,
          ),
        progress,
        previous,
      );
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  const context = new AudioContext();
  try {
    await context.resume();
    return await recognizeSegments(
      segments,
      signal,
      async (part) => {
        const block = context.createBuffer(1, part.length, 16000);
        block.getChannelData(0).set(part);
        try {
          return cleanTranscript(
            await recognizeTrack(Engine!, context, block, lang, signal, phrases),
            lang,
          );
        } catch (error) {
          if (!(error instanceof Error && error.message === "phrases-not-supported")) throw error;
          signal.throwIfAborted();
          return cleanTranscript(
            await recognizeTrack(Engine!, context, block, lang, signal, []),
            lang,
          );
        }
      },
      progress,
      previous,
    );
  } finally {
    await context.close();
  }
}

async function recognizeTrack(
  Engine: Engine,
  context: AudioContext,
  audio: AudioBuffer,
  lang: string,
  signal: AbortSignal,
  phrases: string[],
) {
  const recognition = new Engine();
  if (!("processLocally" in recognition)) throw new Error("speechUnavailable");
  recognition.processLocally = true;
  recognition.lang = lang;
  recognition.continuous = true;
  const Phrase = (
    window as Window & { SpeechRecognitionPhrase?: new (text: string, boost: number) => unknown }
  ).SpeechRecognitionPhrase;
  if (Phrase && phrases.length && "phrases" in recognition) {
    try {
      recognition.phrases = phrases.map((term) => new Phrase(term, 2));
    } catch {
      /* Older recognizers support local audio without biasing. */
    }
  }
  const source = context.createBufferSource();
  source.buffer = audio;
  const output = context.createMediaStreamDestination();
  source.connect(output);
  const track = output.stream.getAudioTracks()[0]!;
  let timer: number | undefined;
  let abort: () => void = () => {};
  try {
    signal.throwIfAborted();
    return await new Promise<string>((resolve, reject) => {
      let text = "";
      recognition.onresult = (e) => {
        const words: string[] = [];
        for (let i = 0; i < e.results.length; i++) {
          const result = e.results[i]!;
          if (result.isFinal) words.push(result[0]!.transcript);
        }
        text = words.join(lang === "en-US" ? " " : "").trim();
      };
      recognition.onerror = (e) =>
        reject(
          new Error(
            e.error === "no-speech"
              ? "speechEmpty"
              : e.error === "phrases-not-supported"
                ? e.error
                : "speechUnavailable",
          ),
        );
      recognition.onend = () => resolve(text);
      source.onended = () => recognition.stop();
      abort = () => reject(new Error("aborted"));
      signal.addEventListener("abort", abort, { once: true });
      timer = window.setTimeout(abort, audio.duration * 1000 + 12000);
      recognition.start(track);
      source.start();
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    source.onended = null;
    recognition.abort();
    track.stop();
    source.disconnect();
  }
}
