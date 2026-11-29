/**
 * Full-viewport countdown veil. Dark enough to read, clear enough to see
 * cameras and lyrics. Opening match is up for the whole MatchCountdownMs
 * (5.0 → 1.0) and lifts for the last second so the clear stage shows before
 * GO; ranked swap stays up until GO so the handoff is as obvious as the start.
 *
 * The headline always names whose turn it is ("Ryan sings first"), never a
 * bare "wait".
 */
import { createPortal } from "react-dom";
import { Digits } from "../ui/Digits.tsx";
import {
  countdownVeilOpacity,
  formatCountdown,
  showCountdownOverlay,
  showSwapOverlay,
  swapVeilOpacity,
} from "./formatCountdown.ts";
import type { VeilCopy } from "./turnCues.ts";

export default function CountdownOverlay({
  remainingMs,
  copy,
  phase = "countdown",
}: {
  remainingMs: number;
  copy: VeilCopy;
  phase?: "countdown" | "swap";
}) {
  const visible = phase === "swap" ? showSwapOverlay(remainingMs) : showCountdownOverlay(remainingMs);
  if (!visible) return null;
  const veil = phase === "swap" ? swapVeilOpacity(remainingMs) : countdownVeilOpacity(remainingMs);
  return createPortal(
    <div
      className="countdown-veil"
      aria-hidden="true"
      style={{ background: `rgb(var(--bg-rgb) / ${veil})` }}
    >
      {phase === "swap" ? <p className="countdown-kicker">Same chorus</p> : null}
      <p className="countdown-headline">
        <span className={copy.mine ? "countdown-go" : "countdown-them"}>{copy.accent}</span>
        {copy.rest}
      </p>
      <p className="countdown-sub">{copy.sub}</p>
      <p className="countdown-num"><Digits value={formatCountdown(remainingMs)} /></p>
    </div>,
    document.body,
  );
}
