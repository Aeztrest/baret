import { approve as copy } from "@baret/content";
import type { ApprovalView } from "@baret/core";
import { T } from "@baret/web-ui/lib/type";
import type { JSX } from "react";
import { assetAmount, chainName } from "./amount.js";

/** The exact terms an approval covers, on the e-mail's page and on the dashboard. */
export function Terms({ approval }: { approval: ApprovalView }): JSX.Element {
  const t = approval.terms;
  const { amount, asset } = assetAmount(t.chain, t.asset, t.amount);
  const rows: [string, string][] = [
    [copy.terms.site, new URL(t.origin).host],
    [copy.terms.amount, `${amount} ${asset}`],
    [copy.terms.payTo, t.payTo],
    [copy.terms.network, chainName(t.chain)],
    [copy.terms.expires, new Date(approval.expiresAt).toLocaleString()],
  ];
  return (
    <dl className="panel grid grid-cols-1 gap-x-8 gap-y-2 md:grid-cols-[auto_minmax(0,1fr)]">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className={T.label}>{label}</dt>
          <dd className="break-all font-mono text-sm text-[color:var(--fg)]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
