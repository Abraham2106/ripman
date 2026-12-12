// Motion for figures that change while you watch: a number that runs to its
// new value, a clock that ticks, and a check for people who asked for less
// movement. Small and dependency-free.

import { useEffect, useRef, useState } from "react";

const reduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The current time, updated every `ms` (one second by default). */
export function useClock(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/**
 * A number that eases to each new value over `ms` instead of jumping, so a
 * change on chain reads as movement. It starts from its first value (no count
 * up on load), and jumps straight there when motion is reduced.
 */
export function useTween(value: number, ms = 700): number {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  const shownRef = useRef(value);
  shownRef.current = shown;
  useEffect(() => {
    if (reduced() || !Number.isFinite(value)) return setShown(value);
    from.current = shownRef.current;
    if (from.current === value) return;
    const start = performance.now();
    let frame = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const e = 1 - (1 - k) ** 3;
      setShown(from.current + (value - from.current) * e);
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, ms]);
  return shown;
}

/** Lovelace as whole ada with thousands separators, eased between values. */
export function AdaTween({ l, digits = 0 }: { l?: bigint; digits?: number }) {
  const v = useTween(l === undefined ? 0 : Number(l) / 1e6);
  if (l === undefined) return <>—</>;
  return <>{v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}<small>ada</small></>;
}

/** A count, eased between values. */
export function CountTween({ n }: { n?: number }) {
  const v = useTween(n ?? 0);
  return <>{n === undefined ? "—" : Math.round(v).toLocaleString("en-US")}</>;
}

/** How long ago `ms` was, in the fewest words: "8 s", "4 min", "2 h", "3 d". */
export function ago(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86_400)} d`;
}

/** Time left until `ms` as "12d 04:22:10", or "00:42:10" under a day. */
export function left(ms: number, now: number): string {
  let s = Math.max(0, Math.floor((ms - now) / 1000));
  const d = Math.floor(s / 86_400);
  s -= d * 86_400;
  const hh = String(Math.floor(s / 3600)).padStart(2, "0");
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return d > 0 ? `${d}d ${hh}:${mm}:${ss}` : `${hh}:${mm}:${ss}`;
}

/** A live countdown to `to`. */
export function Countdown({ to, done = "due now" }: { to: number; done?: string }) {
  const now = useClock();
  return <span className="countdown">{to <= now ? done : left(to, now)}</span>;
}
