"use client";

/**
 * Speech to text with the browser's own recogniser (the Web Speech API), for up
 * to a fixed number of seconds. It costs nothing and no audio reaches our
 * server, though some browsers send it to their maker to be recognised. Where
 * there is no recogniser, the owner types instead.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

interface ResultEvent {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}

interface Recognizer {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: ResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function recognizerClass(): (new () => Recognizer) | null {
  const w = window as unknown as { SpeechRecognition?: new () => Recognizer; webkitSpeechRecognition?: new () => Recognizer };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const never = () => () => {};
/** Null until we're in the browser and can tell. */
export const useSpeechSupported = () => useSyncExternalStore<boolean | null>(never, () => recognizerClass() !== null, () => null);

const NOTHING_HEARD = "I didn’t hear anything. Try again a little closer to the mic, or type your note.";
const PROBLEMS: Record<string, string> = {
  "not-allowed": "The microphone is blocked. Allow it in your browser’s settings, or type your note.",
  "service-not-allowed": "This browser won’t turn speech into text here. Type your note instead.",
  "audio-capture": "No microphone was found. Type your note instead.",
  network: "Turning speech into text needs a connection, and didn’t get one. Try again, or type your note.",
};
const OTHER_PROBLEM = "The microphone stopped unexpectedly. Try again, or type your note.";

/** A phrase as a sentence. The recogniser gives one per pause, usually without punctuation. */
function sentence(phrase: string): string {
  const text = phrase.trim();
  if (!text) return "";
  const capital = text.charAt(0).toUpperCase() + text.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

interface Session {
  recognizer: Recognizer;
  deadline: number;
  timer: number;
  wanted: boolean;
  heard: boolean;
  /** Words not yet finalised. */
  pending: string;
  restarts: number;
}

export function useDictation({ maxSeconds, onSentence }: { maxSeconds: number; onSentence: (text: string) => void }) {
  const [listening, setListening] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(maxSeconds);
  /** What to caption: the words being recognised now, or else the last phrase finished. */
  const [caption, setCaption] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const current = useRef<Session | null>(null);
  const deliver = useRef(onSentence);
  useEffect(() => {
    deliver.current = onSentence;
  });

  /** Hands on a finished phrase. */
  const take = useCallback((session: Session, phrase: string) => {
    const text = sentence(phrase);
    if (!text) return "";
    session.heard = true;
    deliver.current(text);
    return text;
  }, []);

  /** Keeps words the recogniser never got round to finalising. */
  const flush = useCallback(
    (session: Session) => {
      const { pending } = session;
      session.pending = "";
      take(session, pending);
    },
    [take],
  );

  const finish = useCallback(() => {
    const session = current.current;
    if (!session) return;
    current.current = null;
    window.clearInterval(session.timer);
    flush(session);
    setCaption("");
    setListening(false);
    if (!session.heard) setProblem((p) => p ?? NOTHING_HEARD);
  }, [flush]);

  const stop = useCallback(() => {
    const session = current.current;
    if (!session) return;
    session.wanted = false;
    try {
      session.recognizer.stop();
    } catch {
      /* already stopped */
    }
    // Normally `onend` finishes up. If a browser never calls it, don't leave the button stuck.
    window.setTimeout(() => {
      if (current.current === session) finish();
    }, 1500);
  }, [finish]);

  const start = useCallback(() => {
    const Recognition = recognizerClass();
    if (!Recognition || current.current) return;
    const recognizer = new Recognition();
    recognizer.lang = navigator.language?.startsWith("en") ? navigator.language : "en-US";
    recognizer.continuous = true;
    recognizer.interimResults = true;
    const session: Session = { recognizer, deadline: Date.now() + maxSeconds * 1000, timer: 0, wanted: true, heard: false, pending: "", restarts: 0 };

    recognizer.onresult = (event) => {
      let unfinished = "";
      let finished = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result.isFinal) unfinished += result[0].transcript;
        else finished = take(session, result[0].transcript) || finished;
      }
      session.pending = unfinished;
      setCaption(unfinished || finished);
    };
    recognizer.onerror = ({ error }) => {
      // Silence ends a browser's session early; `onend` just starts another while there is time left.
      if (error === "no-speech") return;
      session.wanted = false;
      // "aborted" here means something else took the microphone, such as the other mic button on this page.
      // Starting again would only take it back, and there is nothing to apologise for.
      if (error === "aborted") session.heard = true;
      else setProblem(PROBLEMS[error] ?? OTHER_PROBLEM);
    };
    recognizer.onend = () => {
      if (current.current !== session) return;
      flush(session);
      if (session.wanted && Date.now() < session.deadline && session.restarts++ < 20) {
        try {
          recognizer.start();
          return;
        } catch {
          /* fall through and finish */
        }
      }
      finish();
    };

    setProblem(null);
    try {
      recognizer.start();
    } catch {
      setProblem(OTHER_PROBLEM);
      return;
    }
    current.current = session;
    setSecondsLeft(maxSeconds);
    setListening(true);
    session.timer = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((session.deadline - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left === 0) stop();
    }, 250);
  }, [maxSeconds, finish, flush, stop, take]);

  /** Leaving the page lets go of the microphone at once. */
  useEffect(
    () => () => {
      const session = current.current;
      if (!session) return;
      current.current = null;
      window.clearInterval(session.timer);
      session.recognizer.onend = null;
      session.recognizer.abort();
    },
    [],
  );

  return { listening, secondsLeft, caption, problem, start, stop };
}
