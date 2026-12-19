import { account } from "@baret/content";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { Section, titleIdOf } from "@baret/web-ui/components/Section";
import { T } from "@baret/web-ui/lib/type";
import { LoaderCircle } from "lucide-react";
import { type JSX, useEffect, useRef, useState } from "react";
import { confirmApprovalEmail, takeLinkToken } from "../account/api.js";

/**
 * /account/confirm-email (TB.24g-2b): opened from the confirmation e-mail. The token is in
 * the fragment, so it never reaches a server log; the page sends it once and says what
 * happened. It works signed out: the link is the only credential.
 */
const copy = account.confirmEmail;

export function Component(): JSX.Element {
  const [state, setState] = useState<{ email: string } | "invalid" | "error" | null>(null);
  // Once per page: the token leaves the address bar when read, and a second effect run
  // (React's development check) must not send an empty link.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const token = takeLinkToken();
    if (!token) {
      setState("invalid");
      return;
    }
    void confirmApprovalEmail(token).then(setState);
  }, []);

  return (
    <Section id="confirm-email">
      <div className="grid max-w-3xl gap-6">
        <h1 id={titleIdOf("confirm-email")} className={`${T.h2} text-[color:var(--fg)]`}>
          {copy.title}
        </h1>
        {state === null ? (
          <p className={`${T.body} flex items-center gap-2`} aria-live="polite">
            <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />
            {copy.working}
          </p>
        ) : (
          <p className={T.lead} role={typeof state === "object" ? "status" : "alert"}>
            {typeof state === "object" ? copy.done.replace("{email}", state.email) : copy[state]}
          </p>
        )}
        <div>
          <LinkButton href={copy.action.href} label={copy.action.label} />
        </div>
      </div>
    </Section>
  );
}
