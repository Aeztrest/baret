import { type JSX, useEffect, useLayoutEffect, useRef, useState } from "react";
import HoldButton from "../reactbits/HoldButton.js";

/**
 * A button for what cannot be taken back: hold it down until it fills. Holding is not possible
 * for everyone (a screen reader, a switch, voice control), so a plain press asks a question
 * with two ordinary buttons instead. Nothing happens on one press.
 */
export function Hold({
  label,
  done,
  yes,
  no,
  tone,
  busy = false,
  onConfirm,
}: {
  label: string;
  /** Shown once it is full, while the request runs. */
  done: string;
  yes: string;
  no: string;
  tone: "approve" | "danger";
  busy?: boolean;
  onConfirm: () => void;
}): JSX.Element {
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const back = useRef<HTMLButtonElement>(null);

  // A press from assistive technology is a click without a pointer (detail 0), which the
  // hold button itself does not hear. A layout effect, so it listens from the moment the button
  // is on the page: a plain effect runs later and loses a press in between.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || asking) return;
    const press = (e: MouseEvent) => {
      if (e.detail === 0) setAsking(true);
    };
    el.addEventListener("click", press);
    return () => el.removeEventListener("click", press);
  }, [asking]);
  useEffect(() => {
    if (asking) back.current?.focus();
  }, [asking]);

  if (asking) {
    return (
      <span className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-ink" disabled={busy} onClick={onConfirm}>
          {yes}
        </button>
        <button ref={back} type="button" className="btn" onClick={() => setAsking(false)}>
          {no}
        </button>
      </span>
    );
  }
  return (
    <span ref={box} className="inline-flex">
      <HoldButton
        size="md"
        radius={12}
        holdTime={1100}
        backgroundColor={tone === "approve" ? "var(--fg)" : "var(--ground-deep)"}
        textColor={tone === "approve" ? "var(--ground)" : "var(--fg)"}
        fillColor={tone === "approve" ? "#ff5a0f" : "#b21b07"}
        fillTextColor={tone === "approve" ? "#121316" : "#ffffff"}
        doneLabel={done}
        disabled={busy}
        glow={false}
        onHold={onConfirm}
        onTap={() => setAsking(true)}
        className="hold"
      >
        {label}
      </HoldButton>
    </span>
  );
}
