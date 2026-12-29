import { CHAINS, getChain, policyContext } from "@baret/chains";
import { account } from "@baret/content";
import {
  type ChainConfig,
  createPolicy,
  type GuardPolicy,
  guardPolicySchema,
  POLICY_TEMPLATE_NAMES,
} from "@baret/core";
import { T } from "@baret/web-ui/lib/type";
import { fill } from "@baret/web-ui/lib/util";
import { type FormEvent, type JSX, useEffect, useState } from "react";
import { type KeyPolicy, loadPolicies, savePolicy } from "./api.js";
import {
  ALERT,
  applyDraft,
  CAPS,
  type CapField,
  draftOf,
  type MerchantDraft,
  type RulesError,
} from "./rules.js";

/**
 * The rules bound to a key, per chain (TB.3e). Rules that could not be read are never shown as
 * "none": the form stays closed, so a save cannot overwrite rules the owner did not see.
 */
const copy = account.rules;
const HINT: Partial<Record<CapField, string>> = {
  approveAbove: copy.caps.approveHint,
  alertAtPercent: copy.caps.alertHint,
};
const SORTED = [...CHAINS].sort(
  (a, b) => a.network.localeCompare(b.network) || a.name.localeCompare(b.name),
);

export function RulesPanel({ keyId }: { keyId: string }): JSX.Element {
  const [saved, setSaved] = useState<KeyPolicy[] | "failed" | null>(null);
  const [chainId, setChainId] = useState<string | null>(null);
  useEffect(() => {
    const aborter = new AbortController();
    void loadPolicies(keyId, aborter.signal).then((p) => {
      if (!aborter.signal.aborted) setSaved(p ?? "failed");
    });
    return () => aborter.abort();
  }, [keyId]);

  if (saved === null) return <div className="min-h-60" aria-busy="true" />;
  // A chain that has rules opens first.
  const chain =
    getChain(chainId ?? (saved === "failed" ? "" : (saved[0]?.chain ?? ""))) ?? SORTED[0];
  if (saved === "failed" || !chain) {
    return (
      <p className={T.body} role="alert">
        {copy.unread}
      </p>
    );
  }
  const current = saved.find((p) => p.chain === chain.id) ?? null;
  return (
    <div className="grid gap-6">
      <label className="field max-w-sm">
        {copy.chain}
        <select value={chain.id} onChange={(e) => setChainId(e.target.value)}>
          {SORTED.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <RulesForm
        key={chain.id}
        keyId={keyId}
        chain={chain}
        current={current}
        onChange={(policy) =>
          setSaved([
            ...saved.filter((p) => p.chain !== chain.id),
            ...(policy ? [{ chain: chain.id, policy, updatedAt: new Date().toISOString() }] : []),
          ])
        }
      />
    </div>
  );
}

type Note = "saved" | "cleared" | "failed" | RulesError | null;

function RulesForm({
  keyId,
  chain,
  current,
  onChange,
}: {
  keyId: string;
  chain: ChainConfig;
  current: KeyPolicy | null;
  onChange: (policy: GuardPolicy | null) => void;
}): JSX.Element {
  const [policy, setPolicy] = useState<GuardPolicy | null>(current?.policy ?? null);
  const [draft, setDraft] = useState(policy ? draftOf(policy, chain) : null);
  const [rowIds, setRowIds] = useState<number[]>(() => draft?.merchants.map((_, i) => i) ?? []);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const symbol = chain.usdc?.symbol ?? "";

  const start = (name: (typeof POLICY_TEMPLATE_NAMES)[number]) => {
    const next = createPolicy(name, policyContext(chain));
    setPolicy(next);
    setDraft(draftOf(next, chain));
    setRowIds([]);
    setDirty(true);
    setNote(null);
  };
  const change = (next: NonNullable<typeof draft>) => {
    setDraft(next);
    setDirty(true);
    setNote(null);
  };
  const setMerchant = (at: number, part: Partial<MerchantDraft>) => {
    if (!draft) return;
    change({
      ...draft,
      merchants: draft.merchants.map((m, i) => (i === at ? { ...m, ...part } : m)),
    });
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!policy || !draft || busy) return;
    const next = applyDraft(policy, draft, chain);
    if (typeof next === "string") {
      setNote(next);
      return;
    }
    // The API holds the policy to the same schema; a pin it would refuse stops here.
    if (!guardPolicySchema.safeParse(next).success) {
      setNote("payTo");
      return;
    }
    setBusy(true);
    const ok = await savePolicy(keyId, chain.id, next);
    setBusy(false);
    setNote(ok ? "saved" : "failed");
    if (!ok) return;
    setPolicy(next);
    setDirty(false);
    onChange(next);
  };
  const clear = async () => {
    setBusy(true);
    const ok = await savePolicy(keyId, chain.id, null);
    setBusy(false);
    setClearing(false);
    setNote(ok ? "cleared" : "failed");
    if (!ok) return;
    setPolicy(null);
    setDraft(null);
    setDirty(false);
    onChange(null);
  };

  const message =
    note === null
      ? dirty
        ? copy.unsaved
        : ""
      : note === "saved" || note === "cleared" || note === "failed"
        ? copy[note]
        : fill(copy.invalid[note], { decimals: String(chain.usdc?.decimals ?? 0) });

  return (
    <form className="panel grid gap-8" onSubmit={save} noValidate>
      <p className={T.body}>
        {current ? fill(copy.set, { date: current.updatedAt.slice(0, 10) }) : copy.none}
      </p>

      <fieldset>
        <legend className="mb-3 font-semibold">{copy.start}</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {POLICY_TEMPLATE_NAMES.map((name) => (
            <button
              key={name}
              type="button"
              className="flex flex-col rounded-[14px] border border-[color:var(--control-edge)] p-4 text-left hover:border-[color:var(--fg)]"
              onClick={() => start(name)}
            >
              <span className="block font-semibold">{copy.templates[name].name}</span>
              <span className={T.small}>{copy.templates[name].body}</span>
            </button>
          ))}
        </div>
        {draft ? <p className={`${T.small} mt-2`}>{copy.replaces}</p> : null}
      </fieldset>

      {draft ? (
        <>
          {chain.usdc ? (
            <fieldset>
              <legend className="mb-3 font-semibold">
                {fill(copy.caps.title, { asset: symbol })}
              </legend>
              <div className="form-grid">
                {([...CAPS, ALERT] as const).map((f) => (
                  <label key={f} className="field">
                    {copy.caps[f]}
                    <input
                      inputMode="decimal"
                      autoComplete="off"
                      value={draft.caps[f]}
                      onChange={(e) =>
                        change({ ...draft, caps: { ...draft.caps, [f]: e.target.value } })
                      }
                    />
                    <small>{HINT[f] ?? copy.caps.hint}</small>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <p className={T.body}>{copy.caps.noAsset}</p>
          )}

          <fieldset className="grid gap-4">
            <legend className="font-semibold">{copy.merchants.title}</legend>
            <p className={T.small}>{copy.merchants.body}</p>
            {draft.merchants.map((m, i) => (
              <div key={rowIds[i]} className="form-grid border-t border-[color:var(--rule)] pt-4">
                <label className="field">
                  {copy.merchants.origin}
                  <input
                    type="url"
                    autoComplete="off"
                    placeholder={copy.merchants.originHint}
                    value={m.origin}
                    onChange={(e) => setMerchant(i, { origin: e.target.value })}
                  />
                </label>
                <label className="field">
                  {copy.merchants.payTo}
                  <input
                    autoComplete="off"
                    spellCheck={false}
                    value={m.payTo}
                    onChange={(e) => setMerchant(i, { payTo: e.target.value })}
                  />
                </label>
                {chain.usdc ? (
                  <label className="field">
                    {fill(copy.merchants.maxPrice, { asset: symbol })}
                    <input
                      inputMode="decimal"
                      autoComplete="off"
                      value={m.maxPrice}
                      onChange={(e) => setMerchant(i, { maxPrice: e.target.value })}
                    />
                    <small>{copy.merchants.priceHint}</small>
                  </label>
                ) : null}
                <div className="flex items-center">
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => {
                      setRowIds(rowIds.filter((_, at) => at !== i));
                      change({ ...draft, merchants: draft.merchants.filter((_, at) => at !== i) });
                    }}
                  >
                    {m.origin
                      ? fill(copy.merchants.remove, { site: m.origin })
                      : copy.merchants.removeBlank}
                  </button>
                </div>
              </div>
            ))}
            <div>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setRowIds([...rowIds, Math.max(-1, ...rowIds) + 1]);
                  change({
                    ...draft,
                    merchants: [...draft.merchants, { origin: "", payTo: "", maxPrice: "" }],
                  });
                }}
              >
                {copy.merchants.add}
              </button>
            </div>
          </fieldset>
        </>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        {draft ? (
          <button type="submit" className="btn btn-ink" disabled={busy || !dirty}>
            {busy ? copy.saving : copy.save}
          </button>
        ) : null}
        {current && !clearing ? (
          <button type="button" className="btn" disabled={busy} onClick={() => setClearing(true)}>
            {copy.clear}
          </button>
        ) : null}
        {clearing ? (
          <>
            <button type="button" className="btn" disabled={busy} onClick={clear}>
              {copy.clearConfirm}
            </button>
            <button type="button" className="btn" onClick={() => setClearing(false)}>
              {copy.clearCancel}
            </button>
          </>
        ) : null}
        <p
          role="status"
          className={
            note !== null && note !== "saved" && note !== "cleared"
              ? "text-[color:var(--blocked-ink)]"
              : "text-[color:var(--fg-muted)]"
          }
        >
          {message}
        </p>
      </div>
    </form>
  );
}
