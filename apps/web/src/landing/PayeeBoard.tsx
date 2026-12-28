import { home } from "@baret/content";
import { type JSX, useEffect } from "react";
import SplitFlapText from "../reactbits/SplitFlapText.js";

/**
 * The first screen's one picture: a departures board with the name of who gets paid. It says
 * the shop, turns into a thief while you look, and Baret stops it. For a screen reader it is
 * one sentence; the board itself is hidden from it.
 */
const { board } = home.hero;
export const BOARD_STEPS = board.steps.length;
/** How long each name stands, in ms. The thief stands longest: it is the point. */
const HOLD = [2600, 4200, 3600];
const INK = ["#edede8", "#ff7d6b", "#ff7a35"];

export function PayeeBoard({
  step,
  playing,
  onStep,
}: {
  step: number;
  playing: boolean;
  onStep: (next: number) => void;
}): JSX.Element {
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => onStep((step + 1) % BOARD_STEPS), HOLD[step]);
    return () => clearTimeout(timer);
  }, [step, playing, onStep]);

  const now = board.steps[step] ?? board.steps[0];
  return (
    <div className="board">
      <p className="sr-only">{board.said}</p>
      <div aria-hidden="true">
        <p className="board-label">{now.label}</p>
        <SplitFlapText
          text={now.name}
          intro={false}
          loop={false}
          padTo={9}
          align="center"
          charset="alpha"
          flipsPerChar={5}
          flipDuration={0.08}
          stagger={0.05}
          depth={0.7}
          fontSize="var(--board-size)"
          gap="var(--board-gap)"
          tileRadius="0.12em"
          tileColor="#1d1e22"
          style={{ fontFamily: "var(--font-mono)" }}
          textColor={INK[step] ?? "#edede8"}
        />
      </div>
    </div>
  );
}
