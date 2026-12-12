import React, { useEffect, useState } from 'react';

/* Motion tweaks panel — Igor's live feel-tuning rig. Mounted only when the
   URL carries ?tweaks (App.tsx gate), renders nothing otherwise; ships in
   the bundle but is inert dead weight without the flag. Sliders write the
   motion tokens (index.css :root) as inline custom properties on <html>,
   so every token-driven surface (lg-modal, lg-overlay, lg-reveal, drawer,
   pills) retunes live — open a dialog, feel it, drag, reopen. COPY puts
   the current values on the clipboard for baking into index.css.
   Plain divs only (no Radix, no frost, no animation of its own): a dev
   tool must never participate in the motion it measures.
   Projects panel pace (2026-12-12): three presets for the phone Projects
   panel (dock button and left-edge swipe share one open/close). A pick sets
   --dur-drawer-in, --dur-drawer-out and --ease-drawer on <html> and is kept
   in localStorage (focusos_tweaks_drawer_pace). It is re-applied on mount,
   and this component only mounts with ?tweaks, so without the flag a stored
   pick never changes the app.
   Default pace (2026-12-12, Igor: "calmer is good"): index.css makes Calmer
   the default below 768 px (phones) and keeps Now at 768 px and wider. With
   nothing stored this panel highlights the live default for the current
   width, and RESET clears the inline values so that default applies again. */

type Token = {
  varName: string;
  label: string;
  min: number;
  max: number;
  def: number;
};

const DUR_TOKENS: Token[] = [
  { varName: '--dur-panel-in', label: 'Dialog in', min: 150, max: 700, def: 420 },
  { varName: '--dur-panel-out', label: 'Dialog out', min: 100, max: 500, def: 280 },
  { varName: '--dur-reveal-in', label: 'Reveal in', min: 150, max: 700, def: 360 },
  { varName: '--dur-reveal-out', label: 'Reveal out', min: 100, max: 500, def: 280 },
  { varName: '--dur-drawer-in', label: 'Drawer in', min: 200, max: 700, def: 380 },
  { varName: '--dur-drawer-out', label: 'Drawer out', min: 100, max: 500, def: 260 },
  { varName: '--dur-quick', label: 'Popup in', min: 80, max: 350, def: 200 },
  { varName: '--dur-quick-out', label: 'Popup out', min: 60, max: 300, def: 150 },
  { varName: '--dur-micro', label: 'Micro', min: 60, max: 300, def: 140 },
];

const EASINGS: { label: string; value: string }[] = [
  { label: 'iOS sheet (Vaul)', value: 'cubic-bezier(0.32, 0.72, 0, 1)' },
  { label: 'Confident arrival', value: 'cubic-bezier(0.16, 1, 0.3, 1)' },
  { label: 'Gentle glide', value: 'cubic-bezier(0.22, 1, 0.36, 1)' },
];

type PaceId = 'now' | 'calm' | 'calmer';
type Pace = { id: PaceId; label: string; inMs: number; outMs: number; ease: string };

// Critically damped spring sampled as a CSS linear() curve. index.css holds a
// COPY of this value as the phone default --ease-drawer (CSS cannot import it):
// change both together. tests/drawer-pace-tweaks.spec.ts checks both against
// its own copy (case a: the phone default, case b: the Calmer preset). Not
// exported: this file must export only its component (react-refresh).
const SPRING_LINEAR =
  'linear(0, 0.0354 4.2%, 0.1173 8.3%, 0.22 12.5%, 0.3277 16.7%, 0.4313 20.8%, 0.526 25%, 0.6096 29.2%, 0.6817 33.3%, 0.7428 37.5%, 0.7938 41.7%, 0.836 45.8%, 0.8705 50%, 0.8985 54.2%, 0.9211 58.3%, 0.9392 62.5%, 0.9537 66.7%, 0.9652 70.8%, 0.9743 75%, 0.9815 79.2%, 0.9872 83.3%, 0.9916 87.5%, 0.9951 91.7%, 0.9979 95.8%, 1)';

const PACES: Pace[] = [
  { id: 'now', label: 'Now', inMs: 380, outMs: 260, ease: 'cubic-bezier(0.32, 0.72, 0, 1)' },
  { id: 'calm', label: 'Calm', inMs: 500, outMs: 340, ease: 'cubic-bezier(0.33, 1, 0.68, 1)' },
  { id: 'calmer', label: 'Calmer', inMs: 600, outMs: 400, ease: SPRING_LINEAR },
];
const PACE_KEY = 'focusos_tweaks_drawer_pace';
// Same breakpoint as useIsMobile and the index.css phone default.
const PHONE_QUERY = '(max-width: 767px)';
const supportsLinear = () =>
  typeof CSS !== 'undefined' && CSS.supports('transition-timing-function', 'linear(0, 1)');
/** The pace index.css gives the panel at this width with no inline values set. */
const defaultPace = (): Pace =>
  typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches && supportsLinear()
    ? PACES[2]
    : PACES[0];

const readStoredPace = (): Pace | null => {
  try {
    const id = localStorage.getItem(PACE_KEY);
    return PACES.find((p) => p.id === id) ?? null;
  } catch {
    return null;
  }
};

const setVar = (name: string, value: string) =>
  document.documentElement.style.setProperty(name, value);
const clearVar = (name: string) => document.documentElement.style.removeProperty(name);

const MotionTweaks = () => {
  const [open, setOpen] = useState(false);
  const defaultDurs = (p: Pace) => ({
    ...Object.fromEntries(DUR_TOKENS.map((t) => [t.varName, t.def])),
    '--dur-drawer-in': p.inMs,
    '--dur-drawer-out': p.outMs,
  });
  const [durs, setDurs] = useState<Record<string, number>>(() => defaultDurs(defaultPace()));
  const [ease, setEase] = useState(EASINGS[0].value);
  const [pace, setPace] = useState<PaceId>(() => defaultPace().id);
  const [drawerEase, setDrawerEase] = useState(() => defaultPace().ease);
  const [copied, setCopied] = useState(false);

  const applyPace = (p: Pace) => {
    setVar('--dur-drawer-in', `${p.inMs}ms`);
    setVar('--dur-drawer-out', `${p.outMs}ms`);
    setVar('--ease-drawer', p.ease);
    setPace(p.id);
    setDrawerEase(p.ease);
    setDurs((d) => ({ ...d, '--dur-drawer-in': p.inMs, '--dur-drawer-out': p.outMs }));
  };

  const pickPace = (p: Pace) => {
    applyPace(p);
    try {
      localStorage.setItem(PACE_KEY, p.id);
    } catch {
      /* private mode: the pick still applies for this page */
    }
  };

  // Re-apply a stored pick. This component mounts only with ?tweaks.
  useEffect(() => {
    const stored = readStoredPace();
    if (stored) applyPace(stored);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // With nothing stored, follow the live default when the width crosses 768 px.
  useEffect(() => {
    const mql = window.matchMedia(PHONE_QUERY);
    const onChange = () => {
      // a stored pick or a hand-set slider owns the values: leave them
      if (readStoredPace() || document.documentElement.style.getPropertyValue('--dur-drawer-in')) return;
      const d = defaultPace();
      setPace(d.id);
      setDrawerEase(d.ease);
      setDurs((cur) => ({ ...cur, '--dur-drawer-in': d.inMs, '--dur-drawer-out': d.outMs }));
    };
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  const onDur = (t: Token, v: number) => {
    setDurs((d) => ({ ...d, [t.varName]: v }));
    setVar(t.varName, `${v}ms`);
  };

  const onEase = (v: string) => {
    setEase(v);
    setVar('--ease-sheet', v);
  };

  const reset = () => {
    DUR_TOKENS.forEach((t) => clearVar(t.varName));
    clearVar('--ease-sheet');
    clearVar('--ease-drawer');
    try {
      localStorage.removeItem(PACE_KEY);
    } catch {
      /* ignore */
    }
    const d = defaultPace();
    setPace(d.id);
    setDrawerEase(d.ease);
    setDurs(defaultDurs(d));
    setEase(EASINGS[0].value);
  };

  const copy = async () => {
    const lines = DUR_TOKENS.map((t) => `  ${t.varName}: ${durs[t.varName]}ms;`);
    lines.push(`  --ease-sheet: ${ease};`);
    lines.push(`  --ease-drawer: ${drawerEase};`);
    await navigator.clipboard.writeText(lines.join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      data-testid="motion-tweaks"
      className="fixed bottom-28 right-3 z-[500] font-mono text-[11px] text-white"
    >
      {open && (
        <div
          data-testid="motion-tweaks-panel"
          className="mb-2 w-64 overflow-y-auto overscroll-contain rounded-xl bg-neutral-950 p-3 shadow-2xl backdrop-blur-none"
          style={{ maxHeight: 'calc(100dvh - 176px)' }}
        >
          <div className="mb-2 font-bold tracking-wider">MOTION TWEAKS</div>
          <div className="mb-3">
            <div className="mb-1 font-bold">Projects panel pace</div>
            <div className="flex gap-1.5" role="group" aria-label="Projects panel pace">
              {PACES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  data-testid={`pace-${p.id}`}
                  aria-pressed={pace === p.id}
                  onClick={() => pickPace(p)}
                  className={
                    'min-h-[44px] flex-1 rounded-lg font-bold ' +
                    (pace === p.id ? 'bg-white text-black' : 'bg-white/15 text-white')
                  }
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="mt-1 text-white/60">
              In {PACES.find((p) => p.id === pace)?.inMs}ms / out{' '}
              {PACES.find((p) => p.id === pace)?.outMs}ms
            </div>
          </div>
          {DUR_TOKENS.map((t) => (
            <label key={t.varName} className="mb-1.5 block">
              <span className="flex justify-between">
                <span>{t.label}</span>
                <span>{durs[t.varName]}ms</span>
              </span>
              <input
                type="range"
                min={t.min}
                max={t.max}
                step={10}
                value={durs[t.varName]}
                onChange={(e) => onDur(t, Number(e.target.value))}
                className="w-full"
              />
            </label>
          ))}
          <label className="mb-2 block">
            <span className="mb-0.5 block">Sheet easing</span>
            <select
              value={ease}
              onChange={(e) => onEase(e.target.value)}
              className="w-full rounded bg-white/15 p-1 text-white"
            >
              {EASINGS.map((o) => (
                <option key={o.value} value={o.value} className="text-black">
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-2">
            <button onClick={copy} className="flex-1 rounded bg-white/20 py-1.5 font-bold">
              {copied ? 'COPIED ✓' : 'COPY CSS'}
            </button>
            <button onClick={reset} className="flex-1 rounded bg-white/20 py-1.5 font-bold">
              RESET
            </button>
          </div>
          <div className="mt-1.5 text-white/50">
            Completion fade is timer-locked at 1s — not tunable here.
          </div>
        </div>
      )}
      <button
        type="button"
        data-testid="motion-tweaks-toggle"
        onClick={() => setOpen((o) => !o)}
        className="ml-auto block rounded-full bg-black/85 px-3 py-2 font-bold shadow-2xl"
      >
        {open ? '× MOTION' : '⏱ MOTION'}
      </button>
    </div>
  );
};

export default MotionTweaks;
