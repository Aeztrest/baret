import type { ChainConfig, GuardPolicy } from "@baret/core";
import { fromBaseUnits, toBaseUnits } from "@baret/core";

/**
 * The part of a key's policy the dashboard edits (TB.3e): the payment caps and the allowed
 * sites, in the chain's dollar asset. Everything else in the policy is carried over as it is,
 * so saving here never loosens a rule this form does not show.
 */
export const CAPS = ["perTx", "perHour", "perDay", "approveAbove"] as const;
/** The share of the daily cap at which the owner is e-mailed, in percent (TB.24g-4). */
export const ALERT = "alertAtPercent";
export type CapField = (typeof CAPS)[number] | typeof ALERT;

export interface MerchantDraft {
  readonly origin: string;
  readonly payTo: string;
  readonly maxPrice: string;
}
export interface RulesDraft {
  readonly caps: Readonly<Record<CapField, string>>;
  readonly merchants: readonly MerchantDraft[];
}
export type RulesError = "amount" | "percent" | "origin" | "twice" | "payTo";

type X402 = GuardPolicy["core"]["x402"];
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const originOf = (url: string): string => {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
};
const onChain = (account: string, chain: ChainConfig) => account.startsWith(`${chain.id}:`);

/** Every site the policy names: pinned ones, and ones only on the allowed list. */
function sites(x402: X402): string[] {
  return [
    ...new Set(
      [...x402.merchants.map((m) => m.origin), ...x402.allowedMerchantOrigins].map(originOf),
    ),
  ];
}

export function draftOf(policy: GuardPolicy, chain: ChainConfig): RulesDraft {
  const { x402 } = policy.core;
  const usdc = chain.usdc;
  const shown = (units: string | null | undefined) =>
    usdc && units != null ? fromBaseUnits(units, usdc.decimals) : "";
  const cap = usdc ? x402.caps.find((c) => same(c.asset, usdc.id)) : undefined;
  return {
    caps: {
      perTx: shown(cap?.perTx),
      perHour: shown(cap?.perHour),
      perDay: shown(cap?.perDay),
      approveAbove: shown(cap?.approveAbove),
      alertAtPercent: cap?.alertAtPercent == null ? "" : String(cap.alertAtPercent),
    },
    merchants: sites(x402).map((origin) => {
      const pin = x402.merchants.find((m) => originOf(m.origin) === origin);
      return {
        origin,
        payTo: (pin?.payTo ?? [])
          .filter((a) => onChain(a, chain))
          .map((a) => a.slice(chain.id.length + 1))
          .join(", "),
        maxPrice: shown(usdc && pin?.maxPrice.find((p) => same(p.asset, usdc.id))?.max),
      };
    }),
  };
}

/** The policy with the form's values, or why they cannot be saved. */
export function applyDraft(
  policy: GuardPolicy,
  draft: RulesDraft,
  chain: ChainConfig,
): GuardPolicy | RulesError {
  const usdc = chain.usdc;
  const { x402 } = policy.core;
  const units = (text: string): string | null | undefined => {
    const t = text.trim();
    if (t === "") return null;
    if (!usdc || !/^\d+(\.\d+)?$/.test(t)) return undefined;
    if ((t.split(".")[1]?.length ?? 0) > usdc.decimals) return undefined;
    return toBaseUnits(t, usdc.decimals);
  };

  let caps = x402.caps;
  if (usdc) {
    const [perTx, perHour, perDay, approveAbove] = CAPS.map((f) => units(draft.caps[f]));
    if (
      perTx === undefined ||
      perHour === undefined ||
      perDay === undefined ||
      approveAbove === undefined
    ) {
      return "amount";
    }
    const share = draft.caps.alertAtPercent.trim();
    // An alert with no daily cap would never be sent, so it is refused, not saved.
    if (share !== "" && (!/^([1-9]\d?|100)$/.test(share) || perDay === null)) return "percent";
    caps = [
      ...x402.caps.filter((c) => !same(c.asset, usdc.id)),
      {
        asset: usdc.id,
        perTx,
        perHour,
        perDay,
        approveAbove,
        alertAtPercent: share ? Number(share) : null,
      },
    ];
  }

  const merchants: X402["merchants"] = [];
  for (const m of draft.merchants) {
    const typed = m.origin.trim().replace(/\/$/, "");
    if (!typed.startsWith("https://") || originOf(typed) !== typed.toLowerCase()) return "origin";
    const origin = originOf(typed);
    if (merchants.some((x) => x.origin === origin)) return "twice";
    const accounts = m.payTo.split(/[\s,]+/).filter(Boolean);
    // A pin with no account allows no payee at all, which nobody means by adding a site.
    if (accounts.length === 0) return "payTo";
    const max = units(m.maxPrice);
    if (max === undefined) return "amount";
    const before = x402.merchants.find((x) => originOf(x.origin) === origin);
    merchants.push({
      origin,
      payTo: [
        ...(before?.payTo ?? []).filter((a) => !onChain(a, chain)),
        ...accounts.map((a) => `${chain.id}:${a}` as X402["merchants"][number]["payTo"][number]),
      ],
      maxPrice: [
        ...(before?.maxPrice ?? []).filter((p) => !usdc || !same(p.asset, usdc.id)),
        ...(usdc && max !== null ? [{ asset: usdc.id, max }] : []),
      ],
    });
  }
  return {
    ...policy,
    core: {
      ...policy.core,
      x402: {
        ...x402,
        caps,
        merchants,
        allowedMerchantOrigins: merchants.map((m) => m.origin),
      },
    },
  };
}
