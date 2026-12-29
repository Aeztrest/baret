import { home } from "@baret/content";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { T } from "@baret/web-ui/lib/type";
import { Pause, Play } from "lucide-react";
import { type JSX, useEffect, useState } from "react";
import { Link } from "react-router";
import StarBorder from "../reactbits/StarBorder.js";
import { HexField } from "../site/HexField.js";
import { PayeeBoard } from "./PayeeBoard.js";

/** The first screen: one question, the thing to be afraid of, and one way on. */
const { hero } = home;

export function Hero(): JSX.Element {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(true);
  // Without motion the board stands still on the thief.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setPlaying(false);
      setStep(1);
    }
  }, []);
  return (
    <section className="night hero" aria-labelledby="hero-title">
      <HexField moving={playing} />
      <div className="wrap hero-in">
        <h1 id="hero-title" className={T.h1}>
          {hero.title}
        </h1>
        <PayeeBoard step={step} playing={playing} onStep={setStep} />
        <p className={T.lead}>{hero.body}</p>
        <div className="actions">
          <StarBorder
            as={Link}
            to={hero.actions.primary.href}
            viewTransition
            className="hero-cta"
            style={{ fontWeight: 600 }}
            backgroundColor="#ff5a0f"
            textColor="#121316"
            borderColor="#ff8f52"
            color="#ffffff"
            data-still={playing ? undefined : ""}
            radius={12}
            thickness={2}
          >
            {hero.actions.primary.label}
          </StarBorder>
          <LinkButton
            href={hero.actions.secondary.href}
            label={hero.actions.secondary.label}
            variant="ghostInverse"
            size="lg"
          />
        </div>
        <p className={T.small}>{hero.note}</p>
      </div>
      <button
        type="button"
        className="hero-pause"
        aria-label={playing ? hero.pause : hero.play}
        onClick={() => setPlaying((p) => !p)}
      >
        {playing ? (
          <Pause aria-hidden="true" className="size-4" />
        ) : (
          <Play aria-hidden="true" className="size-4" />
        )}
      </button>
    </section>
  );
}
