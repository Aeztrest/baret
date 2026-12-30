import { account, approve } from "@baret/content";
import { T } from "@baret/web-ui/lib/type";
import { fill } from "@baret/web-ui/lib/util";
import { type JSX, useState } from "react";
import { Hold } from "../site/Hold.js";
import { type AccountKey, decideOwnApproval, type OwnApproval } from "./api.js";
import { Card, Empty } from "./Card.js";
import { amountText, siteOf } from "./Payments.js";
import { Terms } from "./Terms.js";
import { when } from "./when.js";

/**
 * Payments above the owner's amount (TB.24g), decided here by the signed-in owner (ADR-0032).
 * Approving needs a hold, or a second press after a question, as on the e-mail's page.
 */
const copy = account.approvals;

function Waiting({
  approval,
  agent,
  onDone,
}: {
  approval: OwnApproval;
  agent: string;
  onDone: () => void;
}): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<"failed" | "closed" | null>(null);
  const decide = async (decision: "approve" | "reject") => {
    setBusy(true);
    setProblem(null);
    const answer = await decideOwnApproval(approval.id, decision);
    setBusy(false);
    if (answer !== "done") setProblem(answer);
    if (answer !== "failed") onDone();
  };
  return (
    <li className="grid gap-4">
      <h3 className={T.h3}>{fill(copy.from, { agent })}</h3>
      <Terms approval={approval} />
      <p className={T.small}>{approve.note}</p>
      <div className="flex flex-wrap gap-3">
        <Hold
          tone="approve"
          label={approve.approve}
          done={approve.sending}
          yes={approve.confirm}
          no={approve.back}
          busy={busy}
          onConfirm={() => void decide("approve")}
        />
        <button type="button" className="btn" disabled={busy} onClick={() => void decide("reject")}>
          {approve.reject}
        </button>
      </div>
      {problem ? (
        <p className={T.small} role="alert">
          {copy[problem]}
        </p>
      ) : null}
    </li>
  );
}

export function Approvals({
  approvals,
  keys,
  onDone,
}: {
  approvals: readonly OwnApproval[];
  keys: readonly AccountKey[];
  onDone: () => void;
}): JSX.Element {
  const name = (id: string) => keys.find((k) => k.id === id)?.label ?? id;
  const waiting = approvals.filter((a) => a.status === "pending");
  const earlier = approvals.filter((a) => a.status !== "pending");
  const c = copy.columns;
  return (
    <>
      <Card id="waiting-title" title={copy.waiting}>
        {waiting.length === 0 ? (
          <p>{copy.none}</p>
        ) : (
          <ul className="grid gap-8">
            {waiting.map((a) => (
              <Waiting key={a.id} approval={a} agent={name(a.keyId)} onDone={onDone} />
            ))}
          </ul>
        )}
      </Card>
      <Card id="earlier-title" title={copy.history} flush>
        {earlier.length === 0 ? (
          <Empty>{copy.noHistory}</Empty>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th scope="col">{c.site}</th>
                <th scope="col" className="num">
                  {c.amount}
                </th>
                <th scope="col">{c.agent}</th>
                <th scope="col">{c.status}</th>
                <th scope="col">{c.when}</th>
              </tr>
            </thead>
            <tbody>
              {earlier.map((a) => (
                <tr key={a.id}>
                  <th scope="row">{siteOf(a.terms.origin)}</th>
                  <td data-label={c.amount} className="num strong">
                    {amountText(a.terms.chain, a.terms.asset, a.terms.amount)}
                  </td>
                  <td data-label={c.agent}>{name(a.keyId)}</td>
                  <td data-label={c.status}>{copy.status[a.status]}</td>
                  <td data-label={c.when}>
                    <time dateTime={a.createdAt}>{when(a.createdAt)}</time>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
