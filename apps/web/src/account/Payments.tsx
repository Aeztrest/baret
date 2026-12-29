import { account } from "@baret/content";
import { T } from "@baret/web-ui/lib/type";
import { type JSX, useEffect, useRef, useState } from "react";
import { assetAmount, chainName } from "./amount.js";
import { type AccountKey, loadPayments, type Payment } from "./api.js";
import { coinOf, pretty } from "./money.js";
import { when } from "./when.js";

/** The x402 payments Baret allowed (ADR-0023), newest first. */
const copy = account.payments;

export const amountText = (chain: string, asset: string, units: string): string => {
  const a = assetAmount(chain, asset, units);
  return `${coinOf(chain, asset) ? pretty(a.amount) : a.amount} ${a.asset}`;
};
/** A site as people read it; one that does not parse is shown as it is. */
export const siteOf = (origin: string): string => {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
};

interface List {
  readonly payments: readonly Payment[];
  readonly next: string | null;
}

/**
 * New first page over what is shown: older pages the reader opened stay, unless so many
 * payments came in between that the two no longer touch. Then only the new page is true.
 */
export function merge(shown: List, fresh: List): List {
  const known = new Set(fresh.payments.map((p) => p.id));
  if (!shown.payments.some((p) => known.has(p.id))) return fresh;
  const older = shown.payments.filter((p) => !known.has(p.id));
  return older.length === 0 ? fresh : { payments: [...fresh.payments, ...older], next: shown.next };
}

export function Payments({
  keyId,
  keys,
  latest,
  brief = false,
}: {
  /** One agent's payments; null: every agent's. Give the component a new `key` when it changes. */
  keyId: string | null;
  keys: readonly AccountKey[];
  /** The account's newest payment: when it changes, the list is read again. */
  latest: string | null;
  /** Only the newest few, without the payee. */
  brief?: boolean;
}): JSX.Element {
  const [list, setList] = useState<List | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new `latest` is the reason to read again.
  useEffect(() => {
    const aborter = new AbortController();
    void loadPayments({ key: keyId }, aborter.signal).then((page) => {
      if (aborter.signal.aborted) return;
      setFailed(page === null);
      if (page) setList((shown) => (shown ? merge(shown, page) : page));
    });
    return () => aborter.abort();
  }, [keyId, latest]);

  const older = async () => {
    if (!list?.next) return;
    const before = list.next;
    setBusy(true);
    const page = await loadPayments({ key: keyId, before });
    if (!alive.current) return;
    setBusy(false);
    setFailed(page === null);
    if (page) {
      setList((shown) =>
        shown?.next === before
          ? { payments: [...shown.payments, ...page.payments], next: page.next }
          : shown,
      );
    }
  };

  if (!list) {
    return failed ? (
      <p className={T.body} role="alert">
        {copy.failed}
      </p>
    ) : (
      <div className="min-h-32" aria-busy="true" />
    );
  }
  if (list.payments.length === 0) return <p className={T.body}>{copy.none}</p>;
  const c = copy.columns;
  const rows = brief ? list.payments.slice(0, 5) : list.payments;
  const name = (id: string) => keys.find((k) => k.id === id)?.label ?? id;
  return (
    <div className="grid gap-4">
      {failed ? (
        <p className={T.small} role="alert">
          {copy.stale}
        </p>
      ) : null}
      <table className="ruled activity !mb-0">
        <caption className="sr-only">{brief ? copy.latest : copy.title}</caption>
        <thead>
          <tr>
            <th scope="col">{c.site}</th>
            <th scope="col">{c.amount}</th>
            {keyId ? null : <th scope="col">{c.agent}</th>}
            <th scope="col">{c.network}</th>
            {brief ? null : <th scope="col">{c.payTo}</th>}
            <th scope="col">{c.verdict}</th>
            <th scope="col">{c.when}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id}>
              <th scope="row">{siteOf(p.origin)}</th>
              <td data-label={c.amount} className="tabular-nums !text-[color:var(--fg)]">
                {amountText(p.chain, p.asset, p.amount)}
              </td>
              {keyId ? null : <td data-label={c.agent}>{name(p.keyId)}</td>}
              <td data-label={c.network}>{chainName(p.chain)}</td>
              {brief ? null : (
                <td data-label={c.payTo}>
                  <code>{p.payTo}</code>
                </td>
              )}
              <td data-label={c.verdict}>
                <span className="pill" data-verdict={p.decision}>
                  {copy.verdict[p.decision]}
                </span>
              </td>
              <td data-label={c.when}>
                <time dateTime={p.at}>{when(p.at)}</time>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!brief && list.next ? (
        <div>
          <button type="button" className="btn" disabled={busy} onClick={() => void older()}>
            {busy ? copy.loading : copy.older}
          </button>
        </div>
      ) : null}
    </div>
  );
}
