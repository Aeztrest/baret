import { type JSX, lazy, Suspense, useSyncExternalStore } from "react";

/**
 * The night behind a page's opening and its last block: a field of the characters an address is
 * made of, some of them changing. Drawn with WebGL (React Bits LetterGlitch) after the page is
 * readable; without WebGL, without scripts and in print the plain dark ground stays.
 */
const LetterGlitch = lazy(() => import("../reactbits/LetterGlitch.js"));
const GLITCH = ["#ff5a0f", "#ff7d6b", "#8d8d86"];
const never = () => () => {};

export function HexField({
  moving = false,
  clear = "middle",
}: {
  /** Changes on its own. Only beside a pause button; otherwise it answers the pointer alone. */
  moving?: boolean;
  /** Where the words stand, so the field thins out there. */
  clear?: "middle" | "start";
}): JSX.Element {
  const inBrowser = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  return (
    <div className="hex-field" data-clear={clear} aria-hidden="true">
      {inBrowser ? (
        <Suspense fallback={null}>
          <LetterGlitch
            characters="0123456789abcdefx"
            fontFamily='"JetBrains Mono", monospace'
            fontSize={15}
            baseColor="#edede8"
            baseOpacity={0.2}
            glitchColors={GLITCH}
            backgroundColor="#0c0d0f"
            glitchAmount={0.45}
            speed={moving ? 0.8 : 0}
            clickEffect="none"
            centerFade={clear === "middle" ? 0.85 : 0}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
