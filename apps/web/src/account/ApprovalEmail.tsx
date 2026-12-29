import { account as copy } from "@baret/content";
import { T } from "@baret/web-ui/lib/type";
import { fill } from "@baret/web-ui/lib/util";
import { type FormEvent, type JSX, useState } from "react";
import { askApprovalEmail, type EmailAsk, removeApprovalEmail } from "./api.js";

/**
 * Where approval requests go (TB.24g-2). The address takes effect only through the link
 * Baret sends to it, so this form only asks for that link; the page shows the confirmed one.
 */
export function ApprovalEmail({
  current,
  reload,
}: {
  current: string | null;
  reload: () => void;
}): JSX.Element {
  const c = copy.approvalEmail;
  const [editing, setEditing] = useState(current === null);
  const [email, setEmail] = useState("");
  const [answer, setAnswer] = useState<{ ask: EmailAsk; email: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const to = email.trim();
    const ask = await askApprovalEmail(to);
    setBusy(false);
    setAnswer({ ask, email: to });
    if (ask === "sent") setEmail("");
  };
  const remove = async () => {
    setBusy(true);
    if (await removeApprovalEmail()) {
      setEditing(true);
      reload();
    }
    setBusy(false);
  };

  return (
    <section className={`panel grid gap-4`} aria-labelledby="approval-email-title">
      <h3 id="approval-email-title" className={`${T.h3} text-[color:var(--fg)]`}>
        {c.title}
      </h3>
      <p className={T.body}>{c.body}</p>
      <p className={`${T.body} text-[color:var(--fg)]`} data-testid="approval-email">
        {current ? fill(c.current, { email: current }) : c.none}
      </p>
      {current && !editing ? (
        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn" onClick={() => setEditing(true)}>
            {c.change}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={remove}>
            {c.remove}
          </button>
        </div>
      ) : (
        <form className="grid gap-4" onSubmit={submit}>
          <label className="field max-w-md">
            {c.label}
            <input
              type="email"
              autoComplete="email"
              value={email}
              maxLength={254}
              placeholder={c.placeholder}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <div>
            <button type="submit" className="btn" disabled={busy || email.trim() === ""}>
              {c.action}
            </button>
          </div>
        </form>
      )}
      {answer ? (
        <p className={T.small} role={answer.ask === "sent" ? "status" : "alert"}>
          {fill(c[answer.ask], { email: answer.email })}
        </p>
      ) : null}
    </section>
  );
}
