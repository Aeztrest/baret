import {
  type AccountPayment,
  accountActivity,
  accountPayments,
  accountPolicies,
  accountSpending,
  accountSpendingByDay,
  type DaySpending,
  type KeyActivity,
  type KeySpending,
  latestPaymentId,
} from "./account-activity.js";
import { type AccountCheck, accountChecks } from "./account-checks.js";
import {
  type AccountRow,
  acceptTerms,
  createAccountKey,
  createSession,
  deleteSession,
  findSession,
  hasIdentity,
  listAccountKeys,
  ownsKey,
  type Provider,
  revokeAccountKey,
  signIn,
  termsAcceptedAt,
} from "./accounts.js";
import {
  type ApiKeyOwner,
  type ApiKeyRow,
  createApiKey,
  findApiKey,
  listApiKeys,
  revokeApiKey,
  setKeyPlan,
} from "./api-keys.js";
import { type CheckLogEntry, logCheck, pruneCheckLog } from "./check-log.js";
import { type DataReport, dataReport } from "./data-report.js";
import { type KeyPolicyRow, keyPolicies, keyPolicy, setKeyPolicy } from "./key-policy.js";
import { type Migration, migrate } from "./migrate.js";
import { MIGRATIONS } from "./migrations.js";
import {
  approvalEmail,
  clearApprovalEmail,
  confirmEmail,
  dropEmailConfirmation,
  keyOwnerEmail,
  requestEmailConfirmation,
} from "./owner-email.js";
import { accountPlan, listPlans, type PlanRow } from "./plans.js";
import {
  type ReportedEntry,
  type ReportedSourceInfo,
  type ReportedSourceState,
  type ReportedSync,
  replaceReported,
  reportedEntries,
  reportedFailed,
  reportedSources,
} from "./reported.js";
import { type Reputation, reputationOf } from "./reputation.js";
import {
  type LoggedCheck,
  loggedChecks,
  type ReviewInput,
  type ReviewQuery,
  type ReviewStats,
  reviewCheck,
  reviewStats,
} from "./review.js";
import { PgSql, type Sql } from "./sql.js";
import {
  accountSubscription,
  applySubscription,
  type SubscriptionEvent,
  type SubscriptionRow,
} from "./subscriptions.js";
import {
  type ThreatPage,
  type ThreatQuery,
  type ThreatScope,
  type ThreatStats,
  threatIndicators,
  threatStats,
} from "./threats.js";
import {
  countCheck,
  countLookup,
  type LookupRoute,
  type LookupRow,
  lookupsOf,
  monthUsage,
  quotaUsage,
  type UsageRow,
  usageOf,
} from "./usage.js";
import {
  type Approval,
  type ApprovalTerms,
  accountApprovals,
  approvalByToken,
  approvalUsable,
  consumeApproval,
  createApproval,
  decideAccountApproval,
  decideApproval,
  dropApproval,
  findApproval,
} from "./x402-approvals.js";
import {
  claimCapAlert,
  type LedgerEntry,
  type LedgerView,
  ledgerView,
  type RecordOutcome,
  recordPayment,
  releaseCapAlert,
} from "./x402-ledger.js";

/** The API's store (ADR-0016). Features (keys, usage, check log) add their methods here. */
export class Store {
  constructor(
    readonly sql: Sql,
    private readonly migrations: readonly Migration[] = MIGRATIONS,
  ) {}

  /** Applies pending migrations; the API retries it until it passes (ADR-0017, apps/api/src/store-gate.ts). */
  migrate(): Promise<number[]> {
    return migrate(this.sql, this.migrations);
  }

  /** Whether the database answers now (`/health/ready`). Never throws. */
  async ping(): Promise<boolean> {
    try {
      await this.sql.query("SELECT 1");
      return true;
    } catch {
      return false;
    }
  }

  /** A new key, shown once: only its hash is kept. */
  createApiKey(label: string, plan = "free"): Promise<{ key: string; row: ApiKeyRow }> {
    return createApiKey(this.sql, label, plan);
  }

  setKeyPlan(idOrPrefix: string, plan: string): Promise<ApiKeyRow[]> {
    return setKeyPlan(this.sql, idOrPrefix, plan);
  }

  listPlans(): Promise<PlanRow[]> {
    return listPlans(this.sql);
  }

  /** What the key's account (or the key alone) used of its plan this UTC calendar month. */
  quotaUsage(keyId: string, now: Date = new Date()): Promise<number> {
    return quotaUsage(this.sql, keyId, now);
  }

  accountPlan(accountId: string, now: Date = new Date()): Promise<PlanRow & { used: number }> {
    return accountPlan(this.sql, accountId, now);
  }

  applySubscription(e: SubscriptionEvent): Promise<"applied" | "stale" | "unknown_account"> {
    return applySubscription(this.sql, e);
  }

  accountSubscription(accountId: string): Promise<SubscriptionRow | null> {
    return accountSubscription(this.sql, accountId);
  }

  /** Verdicts counted for a key this UTC calendar month. */
  monthUsage(keyId: string, now: Date = new Date()): Promise<number> {
    return monthUsage(this.sql, keyId, now);
  }

  /** Throws when the database cannot be read: the caller must not treat that as "unknown key". */
  findApiKey(key: string): Promise<ApiKeyOwner | null> {
    return findApiKey(this.sql, key);
  }

  listApiKeys(): Promise<ApiKeyRow[]> {
    return listApiKeys(this.sql);
  }

  revokeApiKey(idOrPrefix: string): Promise<ApiKeyRow[]> {
    return revokeApiKey(this.sql, idOrPrefix);
  }

  /** One check answered with a verdict, for a managed key. */
  countCheck(
    keyId: string,
    chain: string,
    at: Date = new Date(),
    decision?: "safe" | "caution" | "blocked",
  ): Promise<void> {
    return countCheck(this.sql, keyId, chain, at, decision);
  }

  usageOf(keyId: string, days: number, now: Date = new Date()): Promise<UsageRow[]> {
    return usageOf(this.sql, keyId, days, now);
  }

  /** One data read (reputation, threat feed) by a managed key (TP.8b). */
  countLookup(keyId: string, route: LookupRoute, at: Date = new Date()): Promise<void> {
    return countLookup(this.sql, keyId, route, at);
  }

  lookupsOf(keyId: string, days: number, now: Date = new Date()): Promise<LookupRow[]> {
    return lookupsOf(this.sql, keyId, days, now);
  }

  /** The owner's policy bound to a key on a chain (TB.3c); null: the request's policy applies. */
  keyPolicy(keyId: string, chain: string): Promise<unknown> {
    return keyPolicy(this.sql, keyId, chain);
  }

  keyPolicies(keyId: string): Promise<KeyPolicyRow[]> {
    return keyPolicies(this.sql, keyId);
  }

  /** Binds a policy the caller has validated; null unbinds it. */
  setKeyPolicy(keyId: string, chain: string, policy: unknown): Promise<void> {
    return setKeyPolicy(this.sql, keyId, chain, policy);
  }

  /** Replaces a fetched source's list (TB.19); null when another instance is writing it. */
  replaceReported(
    info: ReportedSourceInfo,
    addresses: readonly string[],
    at?: Date,
  ): Promise<ReportedSync | null> {
    return replaceReported(this.sql, info, addresses, at);
  }

  reportedFailed(info: ReportedSourceInfo, error: string, at?: Date): Promise<void> {
    return reportedFailed(this.sql, info, error, at);
  }

  reportedSources(): Promise<ReportedSourceState[]> {
    return reportedSources(this.sql);
  }

  reportedEntries(family: string): Promise<ReportedEntry[]> {
    return reportedEntries(this.sql, family);
  }

  /**
   * One x402 payment Baret allowed for a managed key (ADR-0023); a retry is recorded once.
   * `seen`: the version of the ledger view it was judged on (TB.3d).
   */
  recordPayment(entry: LedgerEntry, seen?: string): Promise<RecordOutcome> {
    return recordPayment(this.sql, entry, seen);
  }

  /** The one alert per key, asset and 24 hours that spending nears the daily cap (TB.24g-4). */
  claimCapAlert(keyId: string, asset: string, now: Date = new Date()): Promise<boolean> {
    return claimCapAlert(this.sql, keyId, asset, now);
  }

  releaseCapAlert(keyId: string, asset: string, claimedAt: Date): Promise<void> {
    return releaseCapAlert(this.sql, keyId, asset, claimedAt);
  }

  /**
   * The key's last 24 hours of payments, whether it paid this payee before (ADR-0023) and
   * whom it paid at this origin (TB.24c).
   */
  ledgerView(
    keyId: string,
    payee: { chain: string; payTo: string; origin: string },
    now: Date = new Date(),
  ): Promise<LedgerView> {
    return ledgerView(this.sql, keyId, payee, now);
  }

  /** Opens an approval request (TB.24g). Throws ApprovalLimitError when too many wait. */
  createApproval(a: {
    keyId: string;
    terms: ApprovalTerms;
    termsHash: string;
    tokenHash: string;
    expiresAt: Date;
    now?: Date;
  }): Promise<Approval> {
    return createApproval(this.sql, { ...a, now: a.now ?? new Date() });
  }

  findApproval(keyId: string, id: string, now: Date = new Date()): Promise<Approval | null> {
    return findApproval(this.sql, keyId, id, now);
  }

  approvalByToken(tokenHash: string, now: Date = new Date()): Promise<Approval | null> {
    return approvalByToken(this.sql, tokenHash, now);
  }

  decideApproval(
    tokenHash: string,
    decision: "approved" | "rejected",
    now: Date = new Date(),
  ): Promise<Approval | null> {
    return decideApproval(this.sql, tokenHash, decision, now);
  }

  approvalUsable(keyId: string, id: string, termsHash: string, now: Date = new Date()) {
    return approvalUsable(this.sql, keyId, id, termsHash, now);
  }

  consumeApproval(keyId: string, id: string, termsHash: string, now: Date = new Date()) {
    return consumeApproval(this.sql, keyId, id, termsHash, now);
  }

  /** Opens a confirmation of an approval address (TB.24g-2); throws when asked too often. */
  requestEmailConfirmation(c: {
    accountId: string;
    email: string;
    tokenHash: string;
    now?: Date;
  }): Promise<{ expiresAt: Date }> {
    return requestEmailConfirmation(this.sql, { ...c, now: c.now ?? new Date() });
  }

  confirmEmail(tokenHash: string, now: Date = new Date()): Promise<{ email: string } | null> {
    return confirmEmail(this.sql, tokenHash, now);
  }

  approvalEmail(accountId: string): Promise<string | null> {
    return approvalEmail(this.sql, accountId);
  }

  dropEmailConfirmation(tokenHash: string): Promise<void> {
    return dropEmailConfirmation(this.sql, tokenHash);
  }

  clearApprovalEmail(accountId: string): Promise<void> {
    return clearApprovalEmail(this.sql, accountId);
  }

  keyOwnerEmail(keyId: string): Promise<string | null> {
    return keyOwnerEmail(this.sql, keyId);
  }

  /** What the account's agents asked just now (ADR-0040). */
  accountChecks(
    accountId: string,
    page: Parameters<typeof accountChecks>[2],
  ): Promise<{ checks: AccountCheck[]; more: boolean }> {
    return accountChecks(this.sql, accountId, page);
  }

  /** One `/v1/analyze` call for the check log (TP.5). */
  logCheck(entry: CheckLogEntry): Promise<void> {
    return logCheck(this.sql, entry);
  }

  /** Erases old IPs and deletes old records of the check log (ADR-0037). */
  pruneCheckLog(now: Date = new Date()): Promise<{ deleted: number; ipsErased: number }> {
    return pruneCheckLog(this.sql, now);
  }

  /** What the check log holds over the last `days` days (TP.6). */
  dataReport(days: number, now: Date = new Date()): Promise<DataReport> {
    return dataReport(this.sql, days, now);
  }

  /** Logged checks with their reviews, newest first (TP.22). */
  loggedChecks(query: ReviewQuery): Promise<LoggedCheck[]> {
    return loggedChecks(this.sql, query);
  }

  /** Records the owner's review of one logged check; false when the request id is unknown. */
  reviewCheck(review: ReviewInput): Promise<boolean> {
    return reviewCheck(this.sql, review);
  }

  /** How the reviewed verdicts of a window were labelled (TP.22). */
  reviewStats(days: number, now: Date = new Date()): Promise<ReviewStats> {
    return reviewStats(this.sql, { days, now });
  }

  /** What the check log has seen of one address on one chain (TP.8). */
  reputationOf(chain: string, address: string): Promise<Reputation> {
    return reputationOf(this.sql, chain, address);
  }

  /** Threat indicators from the check log, one page (TP.12). */
  threatIndicators(scope: ThreatScope, query: ThreatQuery): Promise<ThreatPage> {
    return threatIndicators(this.sql, scope, query);
  }

  /** Threat counts per code, chain and day over the last `days` days (TP.12). */
  threatStats(
    scope: ThreatScope,
    window: { days: number; chain?: string; now?: Date },
  ): Promise<ThreatStats> {
    return threatStats(this.sql, scope, { ...window, now: window.now ?? new Date() });
  }

  /** Developer accounts (TP.9, ADR-0018). */
  signIn(
    provider: Provider,
    subject: string,
    name: string,
    email: string | null = null,
  ): Promise<AccountRow & { created: boolean }> {
    return signIn(this.sql, provider, subject, name, email);
  }

  hasIdentity(accountId: string, identities: readonly string[]): Promise<boolean> {
    return hasIdentity(this.sql, accountId, identities);
  }

  createSession(accountId: string, now: Date = new Date()): Promise<string> {
    return createSession(this.sql, accountId, now);
  }

  findSession(token: string, now: Date = new Date()): Promise<AccountRow | null> {
    return findSession(this.sql, token, now);
  }

  deleteSession(token: string): Promise<void> {
    return deleteSession(this.sql, token);
  }

  termsAcceptedAt(accountId: string, version: string): Promise<Date | null> {
    return termsAcceptedAt(this.sql, accountId, version);
  }

  acceptTerms(accountId: string, version: string, now: Date = new Date()): Promise<Date> {
    return acceptTerms(this.sql, accountId, version, now);
  }

  listAccountKeys(accountId: string): Promise<ApiKeyRow[]> {
    return listAccountKeys(this.sql, accountId);
  }

  createAccountKey(accountId: string, label: string): Promise<{ key: string; row: ApiKeyRow }> {
    return createAccountKey(this.sql, accountId, label);
  }

  revokeAccountKey(accountId: string, keyId: string): Promise<ApiKeyRow | null> {
    return revokeAccountKey(this.sql, accountId, keyId);
  }

  ownsKey(accountId: string, keyId: string): Promise<boolean> {
    return ownsKey(this.sql, accountId, keyId);
  }

  /** The dashboard's reads (TF.25): what the account's own keys did. */
  accountActivity(accountId: string, now: Date = new Date()): Promise<KeyActivity[]> {
    return accountActivity(this.sql, accountId, now);
  }

  accountSpending(accountId: string, now: Date = new Date()): Promise<KeySpending[]> {
    return accountSpending(this.sql, accountId, now);
  }

  accountSpendingByDay(
    accountId: string,
    days: number,
    now: Date = new Date(),
  ): Promise<DaySpending[]> {
    return accountSpendingByDay(this.sql, accountId, days, now);
  }

  accountPayments(
    accountId: string,
    page: { keyId?: string | undefined; before?: string | undefined; limit: number },
  ): Promise<{ payments: AccountPayment[]; next: string | null }> {
    return accountPayments(this.sql, accountId, page);
  }

  latestPaymentId(accountId: string): Promise<string | null> {
    return latestPaymentId(this.sql, accountId);
  }

  accountPolicies(accountId: string): Promise<{ keyId: string; chain: string; policy: unknown }[]> {
    return accountPolicies(this.sql, accountId);
  }

  accountApprovals(accountId: string, limit: number, now: Date = new Date()): Promise<Approval[]> {
    return accountApprovals(this.sql, accountId, limit, now);
  }

  /** The signed-in owner's decision on a request of their own key (ADR-0035). */
  decideAccountApproval(
    accountId: string,
    id: string,
    decision: "approved" | "rejected",
    now: Date = new Date(),
  ): Promise<Approval | "closed" | null> {
    return decideAccountApproval(this.sql, accountId, id, decision, now);
  }

  dropApproval(tokenHash: string): Promise<void> {
    return dropApproval(this.sql, tokenHash);
  }

  close(): Promise<void> {
    return this.sql.close();
  }
}

export function openStore(options: {
  url: string;
  timeoutMs: number;
  /** Pool size; the API's default is 5. A one-off command needs one. */
  maxConnections?: number;
}): Store {
  return new Store(new PgSql(options));
}
