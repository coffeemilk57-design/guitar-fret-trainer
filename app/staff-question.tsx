const sharpSteps = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const flatSteps = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];

export function StaffQuestion({ soundingMidi, flats }: { soundingMidi: number; flats: boolean }) {
  const written = soundingMidi + 12;
  const pitchClass = written % 12;
  const octave = Math.floor(written / 12) - 1;
  // E4 sits on the bottom line of the treble staff. Each diatonic step is half a space.
  const step = (octave - 4) * 7 + (flats ? flatSteps : sharpSteps)[pitchClass] - 2;
  const y = 48 - step * 4;
  const ledgerSteps = [];
  for (let n = -2; n >= step; n -= 2) ledgerSteps.push(n);
  for (let n = 10; n <= step; n += 2) ledgerSteps.push(n);
  const accidental = sharpSteps[pitchClass] !== flatSteps[pitchClass];
  const stemDown = step >= 4;
  const stemX = stemDown ? 80 : 90;
  const top = Math.min(1, y - (accidental ? 20 : 6));
  const bottom = Math.max(63, y + (accidental ? 12 : 7));
  return <svg role="img" aria-label="ト音記号の五線譜。表示された音を指板で回答" viewBox={`0 ${top} 124 ${bottom - top}`} style={{ width: "100%", height: "var(--prompt-height, clamp(51px, 17dvh, 74px))", display: "block", color: "#211913", background: "#fcf6e9", borderRadius: 5 }}>
    {[0, 2, 4, 6, 8].map(n => <path key={n} d={`M2 ${48-n*4} H122`} stroke="currentColor" strokeWidth="1.15" />)}
    {/* The spiral of the G clef encircles the second line from the bottom. */}
    <path d="M24 45 C14 45 15 35 22 33 C32 30 35 42 28 47 C19 53 8 46 11 36 C13 28 24 23 27 14 C29 7 27 3 25 5 C19 11 21 23 23 33 L28 55 C29 63 19 64 19 58 C19 54 24 54 24 57" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
    {ledgerSteps.map(n => <path key={n} data-ledger={n} d={`M74 ${48-n*4} H96`} stroke="currentColor" strokeWidth="1.5" />)}
    {accidental && <text x="69" y={y+5} textAnchor="end" fontSize="21" fill="currentColor">{flats ? "♭" : "♯"}</text>}
    <ellipse cx="85" cy={y} rx="5.7" ry="3.6" transform={`rotate(-18 85 ${y})`} fill="currentColor" />
    <line x1={stemX} x2={stemX} y1={y} y2={y+(stemDown ? 24 : -24)} stroke="currentColor" strokeWidth="1.6" />
  </svg>;
}
