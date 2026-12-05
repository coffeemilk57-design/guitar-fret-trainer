"use client";

import { useEffect, useRef, useState } from "react";

const defaults = { bgm: 2, bgmEnabled: true, strings: 4, solfege: false, flats: false, untimed: false, naturals: false, staff: false };
type Preferences = typeof defaults;
const storageKey = "guitar-fret-trainer.preferences.v1";

export function usePreferences() {
  const [preferences, setPreferences] = useState(defaults);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      const data = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
      const level = (value: number, fallback: number, max = 5) =>
        Number.isInteger(value) && value >= 0 && value <= max ? value : fallback;
      setPreferences({
        bgmEnabled: data.bgmEnabled !== false,
        bgm: level(data.bgm, defaults.bgm, 7), strings: level(data.strings, defaults.strings),
        solfege: data.solfege === true, flats: data.flats === true,
        staff: data.staff === true, untimed: data.untimed === true, naturals: data.naturals === true,
      });
    } catch { /* Storage can be unavailable in private browsing. */ }
    setReady(true);
  }, []);
  useEffect(() => {
    if (ready) {
      try { localStorage.setItem(storageKey, JSON.stringify(preferences)); } catch {}
    }
  }, [ready, preferences]);
  return [preferences, setPreferences] as const;
}

const spellings = [
  "C C♯ D D♯ E F F♯ G G♯ A A♯ B",
  "C D♭ D E♭ E F G♭ G A♭ A B♭ B",
  "ド ド♯ レ レ♯ ミ ファ ファ♯ ソ ソ♯ ラ ラ♯ シ",
  "ド レ♭ レ ミ♭ ミ ファ ソ♭ ソ ラ♭ ラ シ♭ シ",
].map(row => row.split(" "));

export function displayNote(pitch: number, prefs: Preferences) {
  return spellings[Number(prefs.solfege) * 2 + Number(prefs.flats)][pitch];
}

export function PracticeSettings({ prefs, change, onOpenChange, audition }: {
  prefs: Preferences; change: (next: Preferences) => void; onOpenChange: (open: boolean) => void; audition: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button className="settings-trigger" onClick={() => { dialog.current?.showModal(); onOpenChange(true); }}>音・表記設定</button>
    <dialog ref={dialog} onClose={() => onOpenChange(false)} aria-label="音・表記設定">
      <form method="dialog">
        <h2>音・表記設定</h2>
        <label>出題<select value={Number(prefs.staff)} onChange={e => change({ ...prefs, staff: e.target.value === "1" })}><option value="0">音名</option><option value="1">五線譜</option></select></label>
        <small>{prefs.staff ? "五線譜はオクターブまで一致で正解" : "音名は同じ音名なら正解"}</small>
        <label>音名<select value={Number(prefs.solfege)} onChange={e => change({ ...prefs, solfege: e.target.value === "1" })}><option value="0">英語</option><option value="1">ドレミ（固定ド）</option></select></label>
        <label>変化音<select value={Number(prefs.flats)} onChange={e => change({ ...prefs, flats: e.target.value === "1" })}><option value="0">♯ シャープ</option><option value="1">♭ フラット</option></select></label>
        {(["bgm", "strings"] as const).map(key => <label key={key}>
          {key === "bgm" ? "BGM" : "指板・判定音"} <span>{prefs[key]}/{key === "bgm" ? 7 : 5}</span>
          <input type="range" aria-label={key === "bgm" ? "BGM音量" : "指板音量"} min="0" max={key === "bgm" ? 7 : 5} value={prefs[key]} onChange={e => change({ ...prefs, [key]: Number(e.target.value) })} />
        </label>)}
        <label>時間制限なし<input type="checkbox" checked={prefs.untimed} onChange={e => change({ ...prefs, untimed: e.target.checked })} /></label>
        <label>ナチュラル音だけ<input type="checkbox" checked={prefs.naturals} onChange={e => change({ ...prefs, naturals: e.target.checked })} /></label>
        <footer><button type="button" onClick={audition}>弦を試聴</button><button>閉じる</button></footer>
      </form>
    </dialog>
    <style jsx>{`
      button, select { background:#473326; color:#fff8e9; border:1px solid #967a62; border-radius:6px; padding:4px 8px; }
      .settings-trigger { font-size:0.75rem; white-space:nowrap; }
      button:disabled { opacity:.6; }
      dialog { margin:auto; padding:12px 16px; width:min(360px,94vw); max-height:94dvh; overflow:auto; border:1px solid #937257; border-radius:12px; background:#261e19; color:#fff5df; }
      dialog::backdrop { background:#140d09aa; }
      form { display:grid; gap:6px; }
      h2 { font-weight:bold; }
      label, footer { display:flex; align-items:center; justify-content:space-between; gap:8px; }
      input { width:42%; accent-color:#e1b775; }
      input[type="checkbox"] { width:auto; }
      footer { margin-top:4px; }
    `}</style>
  </>;
}
