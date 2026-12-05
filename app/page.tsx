"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { StaffQuestion } from "./staff-question";
import { displayNote, PracticeSettings, usePreferences } from "./practice-settings";

const noteNames = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const bgmGainLevels = [0, 0.035, 0.07, 0.12, 0.19, 0.28, 0.50, 0.85];
const guitarStrings = [
  { label: "6E", root: 4, octave: 2 },
  { label: "5A", root: 9, octave: 2 },
  { label: "4D", root: 2, octave: 3 },
  { label: "3G", root: 7, octave: 3 },
  { label: "2B", root: 11, octave: 3 },
  { label: "1E", root: 4, octave: 4 },
];
const highG = [
  { label: "4G", root: 7, octave: 4 },
  { label: "3C", root: 0, octave: 4 },
  { label: "2E", root: 4, octave: 4 },
  { label: "1A", root: 9, octave: 4 },
];
const tunings = {
  guitar: guitarStrings,
  highG,
  lowG: [{ ...highG[0], octave: 3 }, ...highG.slice(1)],
};
type Tuning = keyof typeof tunings;

const practiceRanges = [
  { label: "開放弦（0F）〜7F", start: 0, end: 7 },
  { label: "3〜10F", start: 3, end: 10 },
  { label: "5〜12F", start: 5, end: 12 },
  { label: "9〜15F", start: 9, end: 15 },
  { label: "13〜20F", start: 13, end: 20 },
  { label: "全体（0〜12F）", start: 0, end: 12 },
].map(({ label, start, end }) => ({
  label,
  frets: Array.from({ length: end - start + 1 }, (_, i) => start + i),
}));

const positionMarkers = new Set([3, 5, 7, 9, 12, 15, 17, 19]);


function getNoteName(root: number, fret: number) {
  return noteNames[(root + fret) % 12];
}

function soundingMidi({ octave, root }: typeof guitarStrings[number], fret: number) {
  return 12 * (octave + 1) + root + fret;
}

function getFrequency(root: number, octave: number, fret: number) {
  const semitone = root + fret + (octave - 4) * 12 - 9; // A4 = 440Hz, A = 9
  return 440 * Math.pow(2, semitone / 12);
}

function randomQuestion(strings: typeof guitarStrings, availableStrings: number[], frets: number[], naturals: boolean) {
  const stringIndex = availableStrings[Math.floor(Math.random() * availableStrings.length)];
  const candidates = naturals ? frets.filter(fret => getNoteName(strings[stringIndex].root, fret).length === 1) : frets;
  const fret = candidates[Math.floor(Math.random() * candidates.length)];
  return { stringIndex, fret };
}

function getBgmGainForLevel(level: number) {
  return bgmGainLevels[level];
}

export default function Home() {
  const [tuning, setTuning] = useState<Tuning>("guitar");
  useEffect(() => {
    try {
      const saved = localStorage.getItem("gft-tuning");
      if (saved === "highG" || saved === "lowG") setTuning(saved);
    } catch {}
  }, []);
  function chooseTuning(next: Tuning) {
    setTuning(next);
    try { localStorage.setItem("gft-tuning", next); } catch {}
  }
  return <Practice key={tuning} tuning={tuning} chooseTuning={chooseTuning} />;
}

function Practice({ tuning, chooseTuning }: { tuning: Tuning; chooseTuning: (next: Tuning) => void }) {
  const strings = tunings[tuning];
  const [selectedStrings, setSelectedStrings] = useState(() => strings.map((_, index) => index));
  const availableStringIndices = selectedStrings;
  const stringButtonOrder = strings.map((_, index) => strings.length - index - 1);
  const [rangeIndex, setRangeIndex] = useState(0);
  const { frets } = practiceRanges[rangeIndex];
  const [question, setQuestion] = useState({ stringIndex: 0, fret: 0 });
  const [score, setScore] = useState(0);
  const [round, setRound] = useState(1);
  const [timeLeft, setTimeLeft] = useState(5);
  const [correctCount, setCorrectCount] = useState(0);
  const [wrongCount, setWrongCount] = useState(0);
  const [status, setStatus] = useState<"idle" | "playing" | "correct" | "wrong" | "timeout" | "stopped">("idle");
  const [selectedTap, setSelectedTap] = useState<{ stringIndex: number; fret: number; name: string } | null>(null);
  const [revealTarget, setRevealTarget] = useState<{ stringIndex: number; fret: number; name: string } | null>(null);
  const [bgmOn, setBgmOn] = useState(false);
  const [prefs, setPrefs] = usePreferences();
  const formatNote = (name: string) => displayNote(noteNames.indexOf(name), prefs);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const stringBus = useRef<GainNode | null>(null);
  const stringTail = useRef<number | undefined>(undefined);
  const audibleBgm = useRef(false);
  const ownsPlayback = useRef(false);

  function syncPlaybackSession() {
    try {
      const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
      if (!session) return;
      if (audibleBgm.current || stringTail.current !== undefined) {
        if (session.type === "auto") {
          session.type = "playback";
          ownsPlayback.current = true;
        }
      } else if (ownsPlayback.current) {
        if (session.type === "playback") session.type = "auto";
        ownsPlayback.current = false;
      }
    } catch {
      // Audio playback still works normally when the browser rejects the hint.
    }
  }

  function clearStringTail() {
    window.clearTimeout(stringTail.current);
    stringTail.current = undefined;
    syncPlaybackSession();
  }

  const audioRef = useRef<AudioContext | null>(null);
  const bgmRef = useRef<{ oscillators: OscillatorNode[]; gain: GainNode; intervalId?: number } | null>(null);
  const timerRef = useRef<number | null>(null);
  const nextTimeoutRef = useRef<number | null>(null);

  const targetName = useMemo(() => {
    const stringData = strings[question.stringIndex];
    return getNoteName(stringData.root, question.fret);
  }, [question, strings]);

  const questionToneClass = useMemo(() => {
    if (status === "correct") {
      return "bg-emerald-600/95 border-emerald-400/40 text-emerald-100 shadow-[0_0_28px_rgba(16,185,129,0.24)]";
    }
    if (status === "wrong" || status === "timeout") {
      return "bg-red-600/95 border-red-400/40 text-red-50 shadow-[0_0_28px_rgba(248,113,113,0.24)]";
    }
    if (status === "playing") {
      return "bg-slate-950/90 border-sky-400/30 text-sky-100 shadow-[0_0_30px_rgba(56,189,248,0.22)]";
    }
    return "bg-orange-500/12 border-orange-300/30 text-orange-100 shadow-[0_0_24px_rgba(251,191,36,0.16)]";
  }, [status]);

  useEffect(() => {
    if (status !== "playing" || prefs.untimed || settingsOpen) {
      return;
    }

    if (timeLeft <= 0) {
      playEffect("wrong");
      setStatus("timeout");
      setWrongCount((current) => current + 1);
      setRevealTarget({
        stringIndex: question.stringIndex,
        fret: question.fret,
        name: targetName,
      });
      return;
    }

    timerRef.current = window.setTimeout(() => {
      setTimeLeft((current) => Math.max(current - 1, 0));
    }, 1000);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, [status, timeLeft, question, targetName, prefs.untimed, settingsOpen]);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      if (nextTimeoutRef.current) {
        clearTimeout(nextTimeoutRef.current);
      }
      stopBgm();
      clearStringTail();
      const context = audioRef.current;
      audioRef.current = null;
      if (context && context.state !== "closed") void context.close().catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (settingsOpen) return;
    if (status === "correct" || status === "wrong" || status === "timeout") {
      if (nextTimeoutRef.current) {
        clearTimeout(nextTimeoutRef.current);
      }

      nextTimeoutRef.current = window.setTimeout(() => {
        advanceQuestion();
      }, 750);
    }

    return () => {
      if (nextTimeoutRef.current) {
        clearTimeout(nextTimeoutRef.current);
      }
    };
  }, [status, settingsOpen]);

  const ensureAudioContext = () => {
    if (audioRef.current?.state === "closed") {
      stopBgm();
      audioRef.current = null;
    }
    if (!audioRef.current) {
      audioRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    const context = audioRef.current;
    if (context.state !== "running") void context.resume().catch(() => {});
    return context;
  };

  function stringOutput(context: AudioContext) {
    if (stringBus.current?.context !== context) {
      const gain = context.createGain();
      gain.gain.value = prefs.strings / 5;
      gain.connect(context.destination);
      stringBus.current = gain;
    }
    return stringBus.current;
  }

  useEffect(() => {
    if (!prefs.strings) clearStringTail();
    const bus = stringBus.current;
    if (!bus || bus.context.state === "closed") return;
    const now = bus.context.currentTime;
    bus.gain.cancelScheduledValues(now);
    bus.gain.setValueAtTime(bus.gain.value, now);
    bus.gain.linearRampToValueAtTime(prefs.strings / 5, now + 0.025);
  }, [prefs.strings]);

  const playTone = (root: number, octave: number, fret: number) => {
    if (!prefs.strings && !(bgmOn && prefs.bgm)) return;
    if (prefs.strings) {
      window.clearTimeout(stringTail.current);
      stringTail.current = window.setTimeout(clearStringTail, 1200);
      syncPlaybackSession();
    }
    const context = ensureAudioContext();
    if (bgmOn && !bgmRef.current) startBgm(context);
    if (!prefs.strings) return;
    const frequency = getFrequency(root, octave, fret);
    const now = context.currentTime;
    // A short pick attack with upper partials that decay faster than the fundamental.
    [1, 0.48, 0.24, 0.16, 0.08, 0.045].forEach((weight, index) => {
      const partial = context.createOscillator();
      const envelope = context.createGain();
      const duration = 1.15 / (1 + index * 0.58);
      partial.frequency.value = frequency * (index + 1);
      envelope.gain.setValueAtTime(0, now);
      envelope.gain.linearRampToValueAtTime(0.24 * weight, now + 0.004);
      envelope.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      envelope.gain.linearRampToValueAtTime(0, now + duration + 0.015);
      partial.connect(envelope);
      envelope.connect(stringOutput(context));
      partial.start(now);
      partial.stop(now + duration + 0.016);
      partial.onended = () => { partial.disconnect(); envelope.disconnect(); };
    });
  };

  const playEffect = (type: "correct" | "wrong") => {
    const context = ensureAudioContext();
    if (!prefs.strings) return;
    const osc = context.createOscillator();
    const gain = context.createGain();
    const now = context.currentTime;

    if (type === "correct") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.linearRampToValueAtTime(660, now + 0.08);
      const toneFilter = context.createBiquadFilter();
      toneFilter.type = "lowpass";
      toneFilter.frequency.setValueAtTime(4200, now);
      toneFilter.Q.value = 1;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.023, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
      osc.connect(toneFilter);
      toneFilter.connect(gain);
      gain.connect(stringOutput(context));
      osc.start(now);
      osc.stop(now + 0.12);
    } else {
      osc.type = "sine";
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.linearRampToValueAtTime(210, now + 0.04);
      const notchFilter = context.createBiquadFilter();
      notchFilter.type = "peaking";
      notchFilter.frequency.setValueAtTime(800, now);
      notchFilter.gain.value = -2;
      notchFilter.Q.value = 1;
      const lowpass = context.createBiquadFilter();
      lowpass.type = "lowpass";
      lowpass.frequency.setValueAtTime(3000, now);
      lowpass.Q.value = 1;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.014, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
      osc.connect(notchFilter);
      notchFilter.connect(lowpass);
      lowpass.connect(gain);
      gain.connect(stringOutput(context));
      osc.start(now);
      osc.stop(now + 0.15);
    }

    osc.onended = () => {
      try {
        gain.disconnect();
      } catch {}
      try {
        osc.disconnect();
      } catch {}
    };
  };

  const startBgm = (existingContext?: AudioContext) => {
    audibleBgm.current = prefs.bgm > 0;
    syncPlaybackSession();
    const context = existingContext ?? ensureAudioContext();
    if (bgmRef.current) {
      return;
    }

    const masterGain = context.createGain();
    masterGain.gain.setValueAtTime(0, context.currentTime);
    masterGain.connect(context.destination);

    const noiseBuffer = context.createBuffer(1, context.sampleRate * 0.1, context.sampleRate);
    const noiseData = noiseBuffer.getChannelData(0);
    for (let i = 0; i < noiseData.length; i += 1) {
      noiseData[i] = Math.random() * 2 - 1;
    }

    const playKick = (time: number) => {
      const osc = context.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(120, time);
      osc.frequency.exponentialRampToValueAtTime(40, time + 0.12);
      const gainNode = context.createGain();
      gainNode.gain.setValueAtTime(0.0001, time);
      gainNode.gain.exponentialRampToValueAtTime(0.12, time + 0.02);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, time + 0.18);
      osc.connect(gainNode);
      gainNode.connect(masterGain);
      osc.start(time);
      osc.stop(time + 0.22);
      osc.onended = () => {
        try {
          gainNode.disconnect();
          osc.disconnect();
        } catch {}
      };
    };

    const playHat = (time: number) => {
      const source = context.createBufferSource();
      source.buffer = noiseBuffer;
      const filter = context.createBiquadFilter();
      filter.type = "highpass";
      filter.frequency.value = 7000;
      const gainNode = context.createGain();
      gainNode.gain.setValueAtTime(0.0001, time);
      gainNode.gain.linearRampToValueAtTime(0.04, time + 0.01);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, time + 0.08);
      source.connect(filter);
      filter.connect(gainNode);
      gainNode.connect(masterGain);
      source.start(time);
      source.stop(time + 0.08);
      source.onended = () => {
        try {
          filter.disconnect();
          gainNode.disconnect();
          source.disconnect();
        } catch {}
      };
    };

    const playSnare = (time: number) => {
      const source = context.createBufferSource();
      source.buffer = noiseBuffer;
      const filter = context.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 1800;
      const gainNode = context.createGain();
      gainNode.gain.setValueAtTime(0.0001, time);
      gainNode.gain.linearRampToValueAtTime(0.08, time + 0.01);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, time + 0.12);
      source.connect(filter);
      filter.connect(gainNode);
      gainNode.connect(masterGain);
      source.start(time);
      source.stop(time + 0.12);
      source.onended = () => {
        try {
          filter.disconnect();
          gainNode.disconnect();
          source.disconnect();
        } catch {}
      };
    };

    let step = 0;
    const intervalId = window.setInterval(() => {
      const now = context.currentTime + 0.02;
      if (step % 4 === 0) {
        playKick(now);
      }
      if (step % 2 === 0) {
        playHat(now);
      }
      if (step === 2) {
        playSnare(now);
      }
      step = (step + 1) % 4;
    }, 300);

    const targetGain = getBgmGainForLevel(prefs.bgm);
    audibleBgm.current = prefs.bgm > 0;
    syncPlaybackSession();
    masterGain.gain.setTargetAtTime(targetGain, context.currentTime, 0.08);
    bgmRef.current = { oscillators: [], gain: masterGain, intervalId };
  };

  const stopBgm = () => {
    audibleBgm.current = false;
    syncPlaybackSession();
    if (!bgmRef.current) {
      return;
    }

    const { gain, intervalId } = bgmRef.current;
    if (intervalId) {
      window.clearInterval(intervalId);
    }
    gain.gain.cancelScheduledValues(gain.context.currentTime);
    gain.gain.setValueAtTime(gain.gain.value, gain.context.currentTime);
    gain.gain.linearRampToValueAtTime(0.0001, gain.context.currentTime + 0.08);

    window.setTimeout(() => {
      try {
        gain.disconnect();
      } catch {}
    }, 140);

    bgmRef.current = null;
  };

  useEffect(() => {
    const gain = bgmRef.current?.gain;
    if (!gain) return;
    audibleBgm.current = prefs.bgm > 0;
    syncPlaybackSession();
    const now = gain.context.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(getBgmGainForLevel(prefs.bgm), now + 0.025);
  }, [prefs.bgm]);

  const toggleBgm = () => {
    const enabled = !bgmOn;
    setPrefs(current => ({ ...current, bgmEnabled: enabled }));
    if (enabled) {
      startBgm();
    } else {
      stopBgm();
    }
    setBgmOn(enabled);
  };

  const toggleStringSelection = (index: number) => {
    setSelectedStrings((current) => {
      if (current.includes(index)) {
        if (current.length === 1) {
          return current;
        }
        return current.filter((value) => value !== index);
      }
      return [...current, index].sort((a, b) => a - b);
    });
  };

  const handleStart = () => {
    setScore(0);
    setRound(1);
    setCorrectCount(0);
    setWrongCount(0);
    setQuestion(randomQuestion(strings, availableStringIndices, frets, prefs.naturals));
    setTimeLeft(5);
    setStatus("playing");
    setSelectedTap(null);
    setRevealTarget(null);
    if (prefs.bgmEnabled) {
      startBgm();
      setBgmOn(true);
    }
  };

  const handleStop = () => {
    setStatus("stopped");
    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }
    if (nextTimeoutRef.current) {
      clearTimeout(nextTimeoutRef.current);
    }
    stopBgm();
    setBgmOn(false);
    setSelectedTap(null);
    setRevealTarget(null);
  };

  const advanceQuestion = () => {
    setQuestion(randomQuestion(strings, availableStringIndices, frets, prefs.naturals));
    setTimeLeft(5);
    setStatus("playing");
    setRound((value) => value + 1);
    setSelectedTap(null);
    setRevealTarget(null);
  };

  const canAudition = status === "idle" || status === "stopped";
  const audition = canAudition ? selectedTap : null;

  function changeRange(index: number) {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    if (nextTimeoutRef.current !== null) window.clearTimeout(nextTimeoutRef.current);
    setRangeIndex(index);
    setQuestion(randomQuestion(strings, availableStringIndices, practiceRanges[index].frets, prefs.naturals));
    setSelectedTap(null);
    setRevealTarget(null);
    if (!canAudition) {
      setTimeLeft(5);
      setStatus("playing");
    }
  }

  const handleTap = (stringIndex: number, fret: number) => {
    if ((!canAudition && status !== "playing") || !frets.includes(fret)) return;
    const stringData = strings[stringIndex];
    const tappedName = getNoteName(stringData.root, fret);
    setSelectedTap({ stringIndex, fret, name: tappedName });
    playTone(stringData.root, stringData.octave, fret);

    if (canAudition) return;

    const matches = prefs.staff
      ? soundingMidi(strings[stringIndex], fret) === soundingMidi(strings[question.stringIndex], question.fret)
      : tappedName === targetName;
    if (matches) {
      setScore((value) => value + 1);
      setCorrectCount((value) => value + 1);
      playEffect("correct");
      setStatus("correct");
    } else {
      setWrongCount((value) => value + 1);
      setRevealTarget({ stringIndex: question.stringIndex, fret: question.fret, name: targetName });
      playEffect("wrong");
      setStatus("wrong");
    }
  };

  return (
    <div className="page-shell overflow-x-hidden">
      <main className="content" data-instrument={tuning === "guitar" ? "guitar" : "ukulele"}>
        <section className="status-row">
          <div className="range-picker">
            <select aria-label="楽器・調弦" value={tuning} onChange={e => chooseTuning(e.target.value as Tuning)}>
              <option value="guitar">ギター</option>
              <optgroup label="ウクレレ">
                <option value="highG">ウクレレ High G</option>
                <option value="lowG">ウクレレ Low G</option>
              </optgroup>
            </select>
            <span>練習区画</span>
            <select aria-label="練習区画" value={rangeIndex}
              onChange={event => changeRange(Number(event.target.value))}>
              {practiceRanges.map((range, index) => <option key={range.label} value={index}>{range.label}</option>)}
            </select>
          </div>
          <div className={`status-item question ${questionToneClass}`}>
            <span>{audition ? "試し弾き" : "問題"}</span>
            {prefs.staff
              ? <StaffQuestion writtenMidi={soundingMidi(strings[(audition ?? question).stringIndex], (audition ?? question).fret) + (tuning === "guitar" ? 12 : 0)} flats={prefs.flats} />
              : <strong>{formatNote(audition?.name ?? targetName)}</strong>}
          </div>
          <div className="status-item">
            <span>残り時間</span>
            <strong>{prefs.untimed ? "∞" : timeLeft + "s"}</strong>
          </div>
          <div className="status-item">
            <span>スコア</span>
            <strong>{score}</strong>
          </div>
          <div className="status-item">
            <span>ラウンド</span>
            <strong>{round}</strong>
          </div>
        </section>

        <section className="control-row">
          <div className="string-selector">
            {stringButtonOrder.map((index) => (
              <button
                key={index}
                type="button"
                className={`string-toggle ${selectedStrings.includes(index) ? "active" : ""}`}
                onClick={() => toggleStringSelection(index)}
              >
                {strings.length - index}
              </button>
            ))}
          </div>
          <div className="control-actions">
            <button className="primary-button" onClick={handleStart}>
              {status === "idle" || status === "stopped" ? "開始" : "再開"}
            </button>
            <button className="secondary-button" onClick={toggleBgm} type="button">
              {bgmOn ? "BGMを切る" : "BGMを鳴らす"}
            </button>
            <button className="secondary-button" onClick={handleStop} type="button" disabled={status === "idle" || status === "stopped"}>
              停止
            </button>
          </div>
          <div className="volume-controls">
            <div className="accuracy-small">
              <span>正解率</span>
              <strong>{((correctCount + wrongCount) === 0 ? 0 : ((correctCount / (correctCount + wrongCount)) * 100)).toFixed(1)}%</strong>
            </div>
            <PracticeSettings prefs={prefs} change={setPrefs}
              onOpenChange={setSettingsOpen}
              audition={() => playTone(strings[0].root, strings[0].octave, 0)} />
          </div>
          <div className="feedback-bar">
            {status === "correct" && <span className="correct">正解</span>}
            {status === "wrong" && <span className="wrong">違います</span>}
            {status === "timeout" && <span className="timeout">時間切れ</span>}
            {status === "stopped" && <span className="timeout">停止</span>}
          </div>
        </section>

        <section className="fretboard-card">
          <div className="fretboard-shell" style={{ "--string-count": strings.length, "--fret-count": frets.length } as React.CSSProperties}>
            <div className="fret-labels">
              <div className="string-label" />
              {frets.map((fret) => (
                <div key={`fret-label-${fret}`} className="fret-number">
                  <span className="fret-title">
                    {fret === 0 ? "0 (Open)" : fret}
                  </span>
                </div>
              ))}
            </div>
            <div className="fretboard">
              <div className="inlays" aria-hidden="true">
                {frets.filter(fret => positionMarkers.has(fret)).map(fret => (
                  <div key={fret} className="inlay-column" data-fret={fret}
                    style={{ gridColumn: fret - frets[0] + 1 }}>
                    {fret === 12 ? <><i className="upper">{fret}</i><i className="lower" /></> : <i>{fret}</i>}
                  </div>
                ))}
              </div>
              {strings
                .map((data, index) => ({ data, originalIndex: index }))
                .reverse()
                .map(({ data: stringData, originalIndex }) => (
                  <div key={stringData.label} className="string-row" style={{ "--gauge": (3.4 - originalIndex * 0.48) + "px" } as React.CSSProperties}>
                    <div className="string-label">{stringData.label}</div>
                    {frets.map((fret) => {
                      const name = getNoteName(stringData.root, fret);
                      const isSelected = selectedTap?.stringIndex === originalIndex && selectedTap?.fret === fret;
                      const isRevealTarget = revealTarget?.stringIndex === originalIndex && revealTarget?.fret === fret;
                      const showNote = isSelected || isRevealTarget;
                      const pointClass = [
                        "fret-point",
                        showNote ? "revealed" : "",
                        isSelected && status === "correct" ? "correct" : "",
                        isSelected && status === "wrong" ? "wrong" : "",
                        isRevealTarget && status !== "correct" ? "correct" : "",
                      ]
                        .filter(Boolean)
                        .join(" ");

                      return (
                        <button
                          key={`${originalIndex}-${fret}`}
                          aria-label={`${stringData.label} ${fret === 0 ? "開放弦" : fret + "F"}`}
                          className={`fret-cell ${fret === 0 ? "nut-cell" : ""}`}
                          onClick={() => handleTap(originalIndex, fret)}
                          type="button"
                        >
                          <span className={pointClass}>
                            {showNote ? <span className="note-label">{formatNote(name)}</span> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              {frets[0] === 0 && <div className="nut-line" aria-hidden="true" />}
            </div>
          </div>
        </section>
      </main>

      <style jsx>{`
        .page-shell {
          min-height: 100vh;
          height: 100vh;
          box-sizing: border-box;
          background: #2f1e0f;
          color: #f8fafc;
          display: flex;
          justify-content: center;
          padding: 8px 6px;
          width: 100vw;
          max-width: 100vw;
          overflow-x: hidden;
          background-image: radial-gradient(circle at top, rgba(255, 255, 255, 0.08), transparent 28%), linear-gradient(180deg, #4e2f13 0%, #2f1e0f 45%, #1d1208 100%);
        }

        .content {
          display: grid;
          grid-template-rows: minmax(22px, auto) minmax(26px, auto) 1fr;
          gap: 4px;
          width: 100%;
          height: 100%;
          overflow: hidden;
        }

        :global(html), :global(body) {
          width: 100%;
          height: 100%;
          margin: 0;
          overflow-x: hidden;
        }

        main {
          overflow-x: hidden;
        }

        .status-row,
        .control-row,
        .fretboard-card {
          border-radius: 18px;
          padding: 2px 3px;
          box-shadow: 0 10px 18px rgba(0, 0, 0, 0.18);
          overflow: hidden;
        }

        .status-row,
        .control-row {
          background: rgba(22, 10, 5, 0.92);
          border: 1px solid rgba(255, 255, 255, 0.08);
        }

        .fretboard-card {
          background: linear-gradient(180deg, #6b4428 0%, #4b2c18 48%, #3b2314 100%);
          border: 1px solid rgba(255, 255, 255, 0.08);
          overflow: hidden;
          min-height: 210px;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 14px 16px 16px 24px;
          margin-top: 4px;
        }

        .fretboard-shell {
          --label-width: 80px;
          min-width: auto;
          width: auto;
          max-width: 100%;
          min-height: 200px;
          margin: 0 auto;
          background: linear-gradient(180deg, rgba(255, 255, 255, 0.06), transparent 60%), repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.04), rgba(255, 255, 255, 0.04) 1px, transparent 1px, transparent 8px), linear-gradient(90deg, #6f4227, #58311c 24%, #6f4227);
          border-radius: 22px;
          padding: 10px 4px 4px;
          transform-origin: top left;
        }

        .nut-line {
          position: absolute;
          top: 0;
          bottom: 0;
          /* Place the nut after the open-string column. */
          left: calc(var(--label-width) + (100% - var(--label-width)) / var(--fret-count));
          width: 6px; /* slightly thicker than regular fret borders */
          background: rgba(255, 250, 240, 0.95); /* white-ivory tone */
          z-index: 3;
          pointer-events: none;
        }

        .status-item span {
          color: #cbd5e1;
        }

        .eyebrow {
          display: none;
        }

        .status-row {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 4px;
          align-items: stretch;
        }

        .status-item {
          background: rgba(148, 163, 184, 0.08);
          border-radius: 14px;
          padding: 1px 2px;
          text-align: center;
          min-height: auto;
          height: auto;
          line-height: 1.1;
        }

        .string-selector {
          display: flex;
          flex-wrap: nowrap;
          gap: 3px;
          justify-content: flex-start;
          overflow: hidden;
          min-width: 0;
        }

        .string-toggle {
          border: none;
          border-radius: 999px;
          padding: 4px 6px;
          min-width: 24px;
          font-size: 0.68rem;
          background: rgba(255, 255, 255, 0.08);
          color: #f8fafc;
          cursor: pointer;
          transition: background-color 0.2s ease, transform 0.2s ease;
        }

        .string-toggle.active {
          background: rgba(56, 189, 248, 0.32);
          color: #e0f2fe;
        }

        .string-toggle:hover {
          transform: translateY(-1px);
        }

        .volume-controls {
          display: flex;
          align-items: center;
          gap: 3px;
          color: #cbd5e1;
          justify-content: flex-end;
        }

        .volume-label {
          font-size: 0.78rem;
          color: #e2e8f0;
        }

        .volume-buttons {
          display: flex;
          gap: 5px;
        }

        .volume-step {
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 999px;
          padding: 3px 5px;
          font-size: 0.68rem;
          background: rgba(255, 255, 255, 0.06);
          color: #f8fafc;
          cursor: pointer;
          transition: background-color 0.2s ease, transform 0.2s ease;
        }

        .volume-step.active {
          background: rgba(56, 189, 248, 0.4);
          color: #e0f2fe;
          border-color: rgba(56, 189, 248, 0.6);
        }

        .volume-step:hover {
          transform: translateY(-1px);
        }

        .status-item strong {
          display: block;
          margin-top: 0;
          font-size: 0.76rem;
          color: #e2e8f0;
          line-height: 1.1;
        }

        .status-item span {
          font-size: 0.7rem;
          display: block;
          line-height: 1.1;
        }

        .accuracy-small {
          display: flex;
          flex-direction: column;
          align-items: flex-end;
          justify-content: center;
          font-size: 0.64rem;
          color: #cbd5e1;
          min-width: 0;
          gap: 1px;
        }

        .accuracy-small strong {
          font-size: 0.8rem;
          color: #e2e8f0;
          line-height: 1.1;
        }

        .control-row {
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto auto auto;
          align-items: center;
          gap: 3px;
          min-height: 28px;
        }

        .control-row > * {
          min-width: 0;
        }

        .control-actions {
          display: flex;
          gap: 4px;
          align-items: center;
          justify-content: flex-end;
          min-width: 0;
        }

        .button-row {
          display: flex;
          gap: 1px;
          align-items: center;
          justify-content: center;
        }

        .primary-button,
        .secondary-button {
          border: none;
          border-radius: 10px;
          padding: 4px 6px;
          font-size: 0.64rem;
          cursor: pointer;
          transition: transform 0.16s ease, background-color 0.16s ease;
        }

        .primary-button {
          background: #38bdf8;
          color: #020617;
        }

        .secondary-button {
          background: rgba(148, 163, 184, 0.14);
          color: #e2e8f0;
        }

        .primary-button:hover,
        .secondary-button:hover {
          transform: translateY(-1px);
        }

        .secondary-button:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        .feedback-bar {
          min-height: 1.25rem;
          color: #f8fafc;
          font-weight: 600;
          font-size: 0.78rem;
        }

        .correct {
          color: #86efac;
        }

        .wrong {
          color: #fca5a5;
        }

        .timeout {
          color: #fbbf24;
        }

        .fretboard-card {
          overflow: hidden;
        }

        .fret-labels {
          display: grid;
          grid-template-columns: 80px repeat(var(--fret-count), minmax(60px, 1fr));
          align-items: center;
          gap: 0;
          min-height: 56px;
          padding: 6px 0 6px;
          border-top: 1px solid rgba(255, 255, 255, 0.12);
          margin-top: 4px;
        }

        .fret-number,
        .string-label {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: flex-start;
          position: relative;
          padding: 3px 2px 4px;
          font-size: 0.72rem;
          color: #f8fafc;
        }

        .fret-title {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 2px;
          font-size: 0.88rem;
          line-height: 1.1;
          color: rgba(248, 250, 252, 0.9);
        }


        .fret-number {
          color: rgba(248, 250, 252, 0.8);
        }





        .fretboard {
          display: grid;
          position: relative;
          gap: 8px;
        }

        .string-row {
          display: grid;
          grid-template-columns: 80px repeat(var(--fret-count), minmax(60px, 1fr));
          gap: 0;
          align-items: center;
          position: relative;
        }

        .string-row::before {
          content: "";
          position: absolute;
          left: 80px;
          right: 0;
          top: 50%;
          height: 2px;
          background: linear-gradient(90deg, rgba(248, 250, 252, 0.18), rgba(248, 250, 252, 0.06) 50%, rgba(248, 250, 252, 0.18));
          z-index: 0;
        }

        .fret-cell {
          border-left: 1px solid rgba(255, 255, 255, 0.12);
          background: transparent;
          min-height: 38px;
          border-radius: 0;
          position: relative;
          overflow: hidden;
          transition: transform 0.16s ease, border-color 0.16s ease, background-color 0.16s ease;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          z-index: 1;
        }

        .string-row > .fret-cell:first-of-type {
          border-left: none;
        }

        .fret-cell:hover .fret-point {
          transform: scale(1.1);
          box-shadow: 0 0 18px rgba(255, 255, 255, 0.12);
        }

        .fret-point {
          width: 14px;
          height: 14px;
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.12);
          border: 1px solid rgba(255, 255, 255, 0.2);
          display: flex;
          align-items: center;
          justify-content: center;
          color: transparent;
          font-size: 0.68rem;
          font-weight: 700;
          transition: transform 0.16s ease, background-color 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease, color 0.16s ease;
          z-index: 2;
        }

        .fret-point.revealed {
          width: 34px;
          height: 34px;
          background: rgba(255, 255, 255, 0.14);
          border-color: rgba(56, 189, 248, 0.55);
          color: #f8fafc;
        }

        .nut-cell {
          background: rgba(255, 255, 255, 0.08);
          border-left: 6px solid rgba(255, 255, 255, 0.35);
        }

        .fret-point.correct {
          background: #22c55e;
          border-color: #4ade80;
          color: #020617;
          box-shadow: 0 0 16px rgba(34, 197, 94, 0.55);
        }

        .fret-point.wrong {
          background: #ef4444;
          border-color: #fca5a5;
          color: #f8fafc;
          box-shadow: 0 0 16px rgba(239, 68, 68, 0.55);
        }

        .note-label {
          font-size: 0.88rem;
          font-weight: 700;
          line-height: 1;
          color: inherit;
        }

        @media (max-width: 950px) {
          .status-row {
            grid-template-columns: repeat(4, minmax(0, 1fr));
          }

          .status-row,
          .control-row,
          .fretboard-card {
            padding: 5px 6px;
          }

          .fretboard-shell {
            padding: 6px;
          }

          .status-item {
            padding: 4px 5px;
          }

          .status-item strong {
            font-size: 0.9rem;
          }

          .status-item span {
            font-size: 0.66rem;
          }

          .button-row {
            gap: 4px;
          }

          .primary-button,
          .secondary-button {
            padding: 5px 8px;
            font-size: 0.7rem;
          }

          .volume-label {
            font-size: 0.72rem;
          }

          .volume-step {
            padding: 3px 5px;
            font-size: 0.68rem;
          }

          .fret-labels,
          .string-row {
            grid-template-columns: 48px repeat(var(--fret-count), minmax(30px, 1fr));
          }
          .fretboard-shell {
            --label-width: 48px;
          }

          .fret-cell {
            min-height: 40px;
          }

          .fret-point {
            width: 15px;
            height: 15px;
          }

          .fret-point.revealed {
            width: 32px;
            height: 32px;
          }

          .note-label {
            font-size: 0.72rem;
          }
        }

        @media (max-width: 640px) {
          .page-shell {
            padding: 10px 6px;
          }

          .content {
            gap: 10px;
          }

          .button-row {
            flex-wrap: wrap;
          }

          .status-row {
            grid-template-columns: repeat(4, minmax(0, 1fr));
          }

          .status-row,
          .control-row,
          .fretboard-card {
            padding: 6px;
          }

          .fretboard-shell {
            padding: 6px;
            transform: scale(0.86);
          }

          .string-toggle {
            padding: 6px 10px;
            font-size: 0.86rem;
          }

          .volume-step {
            padding: 5px 7px;
          }

          .fret-labels,
          .string-row {
            grid-template-columns: 48px repeat(var(--fret-count), minmax(28px, 1fr));
          }
          .fretboard-shell {
            --label-width: 48px;
          }

          .fret-cell {
            min-height: 38px;
          }

          .fret-point {
            width: 16px;
            height: 16px;
          }

          .fret-point.revealed {
            width: 34px;
            height: 34px;
          }


          .note-label {
            font-size: 0.72rem;
          }
        }

        @media (max-width: 950px) and (orientation: landscape) {
          .status-row {
            padding: 6px 5px;
          }

          .control-row {
            padding: 6px 5px;
            min-height: 46px;
          }

          .status-item {
            padding: 4px 4px;
          }

          .status-item strong {
            font-size: 0.84rem;
            margin-top: 1px;
          }

          .status-item span {
            font-size: 0.62rem;
          }

          .accuracy {
            font-size: 0.7rem;
          }

          .button-row {
            gap: 3px;
          }

          .primary-button,
          .secondary-button {
            padding: 5px 7px;
            font-size: 0.66rem;
          }

          .volume-controls {
            gap: 4px;
          }

          .volume-label {
            font-size: 0.68rem;
          }

          .volume-step {
            padding: 3px 4px;
            font-size: 0.66rem;
          }

          .fretboard-shell {
            transform: scale(0.8);
            transform-origin: top left;
            width: 100%;
            min-height: 220px;
            padding: 10px 4px 4px;
          }

          .fret-labels,
          .string-row {
            grid-template-columns: 40px repeat(var(--fret-count), minmax(22px, 1fr));
          }
          .fretboard-shell {
            --label-width: 40px;
          }

          .fret-cell {
            min-height: 36px;
          }

          .fret-point {
            width: 12px;
            height: 12px;
          }

          .fret-point.revealed {
            width: 28px;
            height: 28px;
          }

          .note-label {
            font-size: 0.62rem;
          }

          .string-selector {
            justify-content: flex-start;
            gap: 4px;
          }
          :global(html), :global(body) {
            overflow-x: hidden;
          }

          .page-shell,
          .content,
          .status-row,
          .control-row,
          .fretboard-card,
          .fretboard-shell,
          main {
            overflow-x: hidden;
          }

          .page-shell {
            padding: 10px 6px;
          }

          .status-row {
            padding: 6px 4px;
          }

          .control-row {
            padding: 6px 4px;
          }

          .status-row {
            grid-template-columns: repeat(4, minmax(0, 1fr));
            gap: 5px;
          }

          .status-item {
            padding: 5px 4px;
          }

          .status-item strong {
            font-size: 0.9rem;
            margin-top: 2px;
          }

          .status-item span {
            font-size: 0.64rem;
          }

          .accuracy {
            font-size: 0.72rem;
          }

          .button-row {
            flex-wrap: nowrap;
            justify-content: space-between;
            gap: 4px;
          }

          .primary-button,
          .secondary-button {
            padding: 6px 7px;
            font-size: 0.7rem;
          }

          .button-row {
            width: 100%;
          }

          .volume-controls {
            gap: 6px;
            width: 100%;
            justify-content: space-between;
          }

          .volume-label {
            font-size: 0.72rem;
          }

          .volume-buttons {
            flex-wrap: wrap;
            gap: 4px;
          }

          .volume-step {
            padding: 4px 6px;
            font-size: 0.72rem;
          }

          .fretboard-shell {
            transform: scale(0.84);
            transform-origin: top left;
            width: 100%;
            min-height: 240px;
            padding: 10px 4px 4px;
          }

          .fret-labels,
          .string-row {
            grid-template-columns: 42px repeat(var(--fret-count), minmax(24px, 1fr));
          }
          .fretboard-shell {
            --label-width: 42px;
          }

          .fret-cell {
            min-height: 34px;
          }

          .fret-point {
            width: 14px;
            height: 14px;
          }

          .fret-point.revealed {
            width: 30px;
            height: 30px;
          }

          .note-label {
            font-size: 0.66rem;
          }

          .string-selector {
            justify-content: flex-start;
            gap: 6px;
          }
        }

        @media (max-width: 950px) and (max-height: 450px) and (orientation: landscape) {
          .page-shell {
            height: 100dvh;
            min-height: 0;
            padding: 3px 6px;
          }

          .content {
            gap: 2px;
            grid-template-rows: auto auto minmax(0, 1fr);
          }

          .status-row, .control-row, .status-item {
            min-height: 0;
            padding: 2px 4px;
          }

          .fretboard-card, .fretboard-shell {
            min-height: 0;
            margin: 0;
            padding: 2px 4px;
          }

          .fretboard-shell {
            transform: none;
            height: 100%;
            display: grid;
            grid-template-rows: auto minmax(0, 1fr);
          }

          .fret-labels {
            min-height: 0;
            margin: 0;
            padding: 0;
          }

          .string-row { min-height: 0; grid-template-rows: minmax(0, 1fr); }
          .fretboard {
            grid-template-rows: repeat(var(--string-count), minmax(0, 1fr));
            gap: 0;
          }

          .fret-cell {
            height: 100%;
            min-height: 0;
          }

          .fret-point.revealed {
            max-height: 100%;
            aspect-ratio: 1;
            width: auto;
          }
        }

        .status-row {
          grid-template-columns: auto repeat(4, minmax(0, 1fr));
        }

        .fretboard-shell {
          background: repeating-linear-gradient(2deg, transparent 0 5px, #21130d42 6px, transparent 8px 15px), linear-gradient(110deg,#59341f,#70472d 45%,#38251d);
        }
        .string-row::before {
          left: var(--label-width);
          height: var(--gauge);
          background: linear-gradient(#fff2ca,#d8c2a0 45%,#8d8171);
          box-shadow: 0 1px 1px #1c100c;
          pointer-events: none;
        }
        .fret-cell {
          border-left: 0;
          border-right: 2px solid #b8ada0;
          box-shadow: inset -1px 0 #574c41;
        }
        .nut-line { background: #f1e6c9; pointer-events:none; }
        .fret-point:not(.revealed) { opacity:0; }
        .fret-point.revealed { min-width: min(100%, 36px); }
        .fret-number { color:#fff4de; }
        .fretboard { isolation: isolate; }
        .inlays {
          position: absolute;
          inset: 0 0 0 var(--label-width);
          display: grid;
          grid-template-columns: repeat(var(--fret-count), minmax(0, 1fr));
          pointer-events: none;
          z-index: -1;
        }
        .inlay-column { position: relative; container-type: size; }
        .inlay-column i {
          position: absolute;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -50%);
          --diameter: min(19px, 82cqw, calc(56cqh / var(--string-count)));
          width: var(--diameter);
          display: grid;
          place-items: center;
          font: 700 calc(var(--diameter) * .59) / 1 Arial, sans-serif;
          color: #432f1e;
          font-variant-numeric: tabular-nums;
          aspect-ratio: 1;
          border-radius: 50%;
          background: linear-gradient(135deg, #fff8db, #dfd2ac);
          box-shadow: 0 0 0 1px #36271a;
        }
        .inlay-column .upper { top: 33.3333%; }
        .inlay-column .lower { top: 66.6667%; }
        [data-instrument="ukulele"] .inlay-column .upper { top: 25%; }
        [data-instrument="ukulele"] .inlay-column .lower { top: 75%; }

        .status-item.question {
          grid-column: 2;
          grid-row: 1;
          background: #231811;
        }
        .status-item.question strong {
          font-size: clamp(22px, 3.8vw, 38px);
          color: #fff6dc;
          line-height: 1;
        }
        .range-picker {
          display: grid;
          align-content: center;
          padding-inline: 4px;
          font-size: 0.7rem;
          line-height: 1.2;
        }

        .range-picker select {
          color: #f8fafc;
          background: #382619;
          border: 1px solid #928376;
          border-radius: 4px;
        }

        @media (orientation: landscape) and (max-width: 950px) and (max-height: 450px) {
          .status-item.question {
            --prompt-height: clamp(51px, 17dvh, 74px);
            container-type: inline-size;
          }
          .status-item.question strong {
            height: var(--prompt-height);
            display: grid;
            place-items: center;
            margin: 0;
            white-space: nowrap;
            font-size: min(24cqi, 12dvh);
          }
        }

        @media (orientation: portrait), (min-width: 720px) and (min-height: 540px) {
          .fret-point:not(.revealed) {
            opacity: 1;
            width: min(64%, 25px);
            height: min(40%, 19px);
            border: 1px solid rgba(255, 236, 204, .34);
            border-radius: 5px;
            background: transparent;
            box-shadow: none;
          }
        }

        @media (orientation: landscape) and (min-width: 720px) and (min-height: 540px) {
          .page-shell { height: auto; min-height: 100dvh; padding: 14px 16px; }
          .content {
            width: min(100%, 960px); height: auto; align-content: start;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            grid-template-rows: auto auto auto auto auto; gap: 6px;
          }
          .status-row { display: contents; }
          .status-item { grid-row: 4; padding: 4px; }
          .status-item.question { grid-column: 1 / -1; grid-row: 1; padding: 4px; }
          .status-item.question strong { font-size: 48px; }
          .status-item.question :global(svg) { height: clamp(130px, 21dvh, 190px) !important; }
          .fretboard-card {
            grid-column: 1 / -1; grid-row: 2; min-height: 0;
            margin: 0; padding: 5px;
          }
          .fretboard-shell {
            --label-width: 42px;
            width: 100%; min-height: 0; transform: none; padding: 4px 6px;
          }
          .fret-labels, .string-row {
            grid-template-columns: var(--label-width) repeat(var(--fret-count), minmax(0, 1fr));
          }
          .fret-labels { margin: 0; padding: 2px 0; min-height: 26px; }
          .fretboard { gap: 0; }
          .fret-cell { min-height: clamp(34px, 5.8dvh, 54px); }
          .control-row { grid-column: 1 / -1; grid-row: 3; padding: 5px 8px; }
          .range-picker { grid-column: 1 / -1; grid-row: 5; display: flex; justify-content: center; gap: 8px; }
        }

        @media (orientation: portrait) {
          .page-shell {
            height: 100dvh; min-height: 0;
            padding: max(4px, env(safe-area-inset-top)) 4px max(4px, env(safe-area-inset-bottom));
          }
          :global(body:has(nextjs-portal)) .page-shell { padding-bottom: max(48px, env(safe-area-inset-bottom)); }
          .content {
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            grid-template-rows: auto minmax(210px, 1fr) auto auto auto;
            gap: 4px; overflow-y: auto;
          }
          .status-row { display: contents; }
          .status-item { grid-row: 4; padding: 2px; }
          .status-item.question {
            grid-column: 1 / -1; grid-row: 1; padding: 3px;
          }
          @media (max-width: 640px) {
            .content {
              align-content: start;
              grid-template-rows: auto minmax(228px, .85fr) auto auto auto;
            }
            .content[data-instrument="ukulele"] {
              grid-template-rows: auto minmax(192px, .60fr) auto auto auto;
            }
            .status-item.question { --prompt-height: clamp(110px, 23dvh, 178px); }
            .status-item.question strong {
              display: grid; place-items: center; height: var(--prompt-height);
              margin: 0; white-space: nowrap; font-size: clamp(44px, 15vw, 72px);
            }
          }
          @media (min-width: 641px) {
            .status-item.question strong { font-size: clamp(36px, 12vw, 52px); }
          }
          .status-item.question :global(svg) { height: var(--prompt-height, clamp(110px, 23dvh, 178px)) !important; }
          .fretboard-card { grid-column: 1 / -1; grid-row: 2; }
          .control-row { grid-column: 1 / -1; grid-row: 3; grid-template-columns: auto minmax(0, 1fr); gap: 3px; }
          .range-picker { grid-column: 1 / -1; grid-row: 5; display: flex; align-items: center; justify-content: center; gap: 6px; }
          .string-selector, .control-actions { gap: 2px; }
          .string-toggle { min-width: 20px; padding: 4px 2px; }
          .control-actions button { padding: 5px 3px; white-space: nowrap; }
          .volume-controls { justify-content: flex-start; }
          .fretboard-card { min-height: 0; padding: 3px; margin: 0; }
          .fretboard-shell {
            --label-width: 24px;
            display: grid; grid-template-rows: auto minmax(0, 1fr);
            width: 100%; height: 100%; min-height: 0;
            padding: 3px; transform: none;
          }
          .fret-labels, .string-row {
            grid-template-columns: var(--label-width) repeat(var(--fret-count), minmax(0, 1fr));
          }
          .fret-labels { min-height: 0; padding: 2px 0; margin: 0; }
          .fret-title, .string-label { font-size: .7rem; }
          .fretboard { grid-template-rows: repeat(var(--string-count), minmax(0, 1fr)); gap: 0; }
          .fret-cell { height: 100%; min-height: 0; }
          .fret-point.revealed { min-width: 0; width: 100%; max-width: 36px; }
        }
      `}</style>
    </div>
  );
}
