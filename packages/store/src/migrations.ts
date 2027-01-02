import type { Migration } from "./migrate.js";

/**
 * The schema, in order. Append only: a migration that has run anywhere is never edited or
 * removed; a change is a new migration.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    id: 1,
    name: "api_keys",
    // Only the SHA-256 of a key is kept: a leaked table gives no usable key. The prefix is
    // the key's public start, shown in lists and logs so a key can be named without itself.
    sql: `
      CREATE TABLE api_keys (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        key_hash text NOT NULL UNIQUE,
        prefix text NOT NULL,
        label text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        revoked_at timestamptz
      );
      CREATE INDEX api_keys_prefix ON api_keys (prefix);
    `,
  },
  {
    id: 2,
    name: "usage_daily",
    // One counter per managed key, chain (CAIP-2) and UTC day: what a plan limit and an
    // invoice read. Owner and anonymous calls are not billed and are not counted here.
    sql: `
      CREATE TABLE usage_daily (
        key_id uuid NOT NULL REFERENCES api_keys (id),
        chain text NOT NULL,
        day date NOT NULL,
        checks integer NOT NULL CHECK (checks > 0),
        PRIMARY KEY (key_id, day, chain)
      );
    `,
  },
  {
    id: 3,
    name: "check_log",
    // Every /v1/analyze call as received and as answered (ADR-0016 §3; owner, 2026-11-29:
    // keep everything, raw, the client IP included; the privacy review TP.13 tunes it).
    // chain and decision are copied out of the JSON so the data report can group on them.
    sql: `
      CREATE TABLE check_log (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        at timestamptz NOT NULL DEFAULT now(),
        caller text NOT NULL CHECK (caller IN ('owner', 'managed', 'anonymous')),
        key_id uuid REFERENCES api_keys (id),
        status integer NOT NULL,
        chain text,
        decision text,
        duration_ms integer NOT NULL,
        engine_version text NOT NULL,
        request_id text NOT NULL,
        client_ip text,
        user_agent text,
        origin text,
        request jsonb,
        response jsonb
      );
      CREATE INDEX check_log_at ON check_log (at);
      CREATE INDEX check_log_chain_at ON check_log (chain, at);
    `,
  },
  {
    id: 4,
    name: "plans",
    // Plans are data (TP.7). monthly_checks is the verdicts a key may get per UTC calendar
    // month; NULL is no limit. Only the plans with a decided quota are here: Free is 10k
    // (docs/PRODUCT.md §4); the paid tiers' quotas wait for the owner (TASKS.md D13).
    sql: `
      CREATE TABLE plans (
        name text PRIMARY KEY,
        monthly_checks integer CHECK (monthly_checks > 0)
      );
      INSERT INTO plans (name, monthly_checks) VALUES ('free', 10000), ('unlimited', NULL);
      ALTER TABLE api_keys ADD COLUMN plan text NOT NULL DEFAULT 'free' REFERENCES plans (name);
    `,
  },
  {
    id: 5,
    name: "accounts",
    // Developer accounts (TP.9, ADR-0018): GitHub's numeric id and login, nothing else.
    // A session is a random token in a cookie; only its SHA-256 is kept, with an expiry.
    sql: `
      CREATE TABLE accounts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        github_id bigint NOT NULL UNIQUE,
        login text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        signed_in_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE sessions (
        token_hash text PRIMARY KEY,
        account_id uuid NOT NULL REFERENCES accounts (id),
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL
      );
      CREATE INDEX sessions_account ON sessions (account_id);
      ALTER TABLE api_keys ADD COLUMN account_id uuid REFERENCES accounts (id);
      CREATE INDEX api_keys_account ON api_keys (account_id);
    `,
  },
  {
    id: 6,
    name: "identities",
    // Sign-in with more than one provider (ADR-0019): an account is reached through one or
    // more identities (provider + the provider's stable user id). The GitHub id moves out of
    // accounts; `login` becomes `name`, what the page shows (a GitHub login, a Google e-mail).
    sql: `
      CREATE TABLE identities (
        provider text NOT NULL CHECK (provider IN ('github', 'google')),
        subject text NOT NULL,
        account_id uuid NOT NULL REFERENCES accounts (id),
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (provider, subject)
      );
      CREATE INDEX identities_account ON identities (account_id);
      INSERT INTO identities (provider, subject, account_id)
        SELECT 'github', github_id::text, id FROM accounts;
      ALTER TABLE accounts DROP COLUMN github_id;
      ALTER TABLE accounts RENAME COLUMN login TO name;
    `,
  },
  {
    id: 7,
    name: "plan_rates",
    // Requests a key may make per minute (TP.7a), on top of the per-IP limit. NULL: no per-key
    // limit. Free gets one a second; unlimited is bounded too, so one runaway client cannot
    // take the API's capacity from the others.
    sql: `
      ALTER TABLE plans ADD COLUMN per_minute integer CHECK (per_minute > 0);
      UPDATE plans SET per_minute = 60 WHERE name = 'free';
      UPDATE plans SET per_minute = 600 WHERE name = 'unlimited';
    `,
  },
  {
    id: 8,
    name: "plan_threat_feed",
    // Whether a key on the plan may read the threat feed (TP.12): a data product sold apart
    // from checks (docs/PRODUCT.md §4), so Free does not include it.
    sql: `
      ALTER TABLE plans ADD COLUMN threat_feed boolean NOT NULL DEFAULT false;
      UPDATE plans SET threat_feed = true WHERE name = 'unlimited';
    `,
  },
  {
    id: 9,
    name: "lookup_daily",
    // Data reads per managed key, route and UTC day (TP.8b): reputation lookups and threat
    // feed reads are sold apart from checks, so they are counted apart. No quota yet (D13).
    sql: `
      CREATE TABLE lookup_daily (
        key_id uuid NOT NULL REFERENCES api_keys (id),
        route text NOT NULL CHECK (route IN ('reputation', 'threats', 'threats_stats')),
        day date NOT NULL,
        lookups integer NOT NULL CHECK (lookups > 0),
        PRIMARY KEY (key_id, day, route)
      );
    `,
  },
  {
    id: 10,
    name: "check_review",
    // The owner's review of logged checks (TP.22): whether each verdict was right, and what it
    // should have been. One review per request id; a new review replaces the old one.
    sql: `
      CREATE INDEX check_log_request_id ON check_log (request_id);
      CREATE TABLE check_review (
        request_id text PRIMARY KEY,
        reviewed_at timestamptz NOT NULL DEFAULT now(),
        label text NOT NULL
          CHECK (label IN ('correct', 'false_positive', 'false_negative', 'wrong_reason', 'unclear')),
        expected text CHECK (expected IN ('safe', 'caution', 'blocked')),
        note text
      );
    `,
  },
  {
    id: 11,
    name: "x402_ledger",
    // The x402 payments Baret allowed for a managed key (ADR-0023): the caps and the
    // first-payment warning read this, not the caller's history. A retry of one request
    // (same payment_hash) is one row. The payee is lower-cased.
    sql: `
      CREATE TABLE x402_ledger (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        key_id uuid NOT NULL REFERENCES api_keys (id),
        chain text NOT NULL,
        asset text NOT NULL,
        pay_to text NOT NULL,
        amount numeric(78, 0) NOT NULL CHECK (amount >= 0),
        origin text NOT NULL,
        payment_hash text NOT NULL,
        request_id text NOT NULL,
        decision text NOT NULL CHECK (decision IN ('safe', 'caution')),
        recorded_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (key_id, payment_hash)
      );
      CREATE INDEX x402_ledger_window ON x402_ledger (key_id, recorded_at);
      CREATE INDEX x402_ledger_payee ON x402_ledger (key_id, chain, pay_to);
    `,
  },
  {
    id: 12,
    name: "api_key_policies",
    // The owner's policy bound to a managed key, per chain (TB.3c, ADR-0024): a request
    // with that key on that chain is judged by it, whatever policy it carries. Stored as the
    // API validated it; the store does not know the policy's shape.
    sql: `
      CREATE TABLE api_key_policies (
        key_id uuid NOT NULL REFERENCES api_keys (id),
        chain text NOT NULL,
        policy jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (key_id, chain)
      );
    `,
  },
  {
    id: 13,
    name: "reported_sources",
    // Public lists of reported addresses fetched by the API (TB.19, ADR-0025), kept here
    // because their licence may not allow the repository. A dropped address keeps its row
    // with removed_at; addresses are lower case.
    sql: `
      CREATE TABLE reported_sources (
        source text PRIMARY KEY,
        licence text NOT NULL,
        url text NOT NULL,
        family text NOT NULL,
        reason_code text NOT NULL,
        confidence text NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
        fetched_at timestamptz,
        ok_at timestamptz,
        entries integer NOT NULL DEFAULT 0,
        error text
      );
      CREATE TABLE reported_entries (
        source text NOT NULL REFERENCES reported_sources (source),
        address text NOT NULL CHECK (address = lower(address)),
        first_seen timestamptz NOT NULL DEFAULT now(),
        last_seen timestamptz NOT NULL DEFAULT now(),
        removed_at timestamptz,
        PRIMARY KEY (source, address)
      );
    `,
  },
  {
    id: 14,
    name: "x402_approvals",
    // The owner's approvals of single x402 payments above their threshold (TB.24g). Only
    // the SHA-256 of the owner's link token is kept, as for API keys. terms_hash binds the
    // approval to one payment's terms; used_at makes it single-use.
    sql: `
      CREATE TABLE x402_approvals (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        key_id uuid NOT NULL REFERENCES api_keys (id),
        chain text NOT NULL,
        asset text NOT NULL,
        pay_to text NOT NULL CHECK (pay_to = lower(pay_to)),
        amount numeric(78, 0) NOT NULL CHECK (amount >= 0),
        origin text NOT NULL,
        scheme text NOT NULL,
        terms_hash text NOT NULL,
        token_hash text NOT NULL UNIQUE,
        status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        decided_at timestamptz,
        used_at timestamptz
      );
      CREATE INDEX x402_approvals_key ON x402_approvals (key_id, status, expires_at);
    `,
  },
  {
    id: 15,
    name: "owner_emails",
    // Where an account's owner approves x402 payments (TB.24g-2): set only through a link
    // sent to the address, whose token is kept as its SHA-256.
    sql: `
      ALTER TABLE accounts ADD COLUMN approval_email text;
      CREATE TABLE email_confirmations (
        token_hash text PRIMARY KEY,
        account_id uuid NOT NULL REFERENCES accounts (id),
        email text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        used_at timestamptz
      );
      CREATE INDEX email_confirmations_account ON email_confirmations (account_id, created_at);
    `,
  },
  {
    id: 16,
    name: "account_email",
    // The e-mail the sign-in provider verified (GitHub's primary, Google's), for account
    // mail such as the welcome; refreshed at each sign-in. Accounts are still never joined
    // by it (ADR-0019).
    sql: "ALTER TABLE accounts ADD COLUMN email text;",
  },
  {
    id: 17,
    name: "x402_cap_alerts",
    // When a key's owner was last told that spending in an asset nears the daily cap
    // (TB.24g-4): one e-mail per key, asset and 24 hours. The asset is lower-cased.
    sql: `
      CREATE TABLE x402_cap_alerts (
        key_id uuid NOT NULL REFERENCES api_keys (id),
        asset text NOT NULL CHECK (asset = lower(asset)),
        sent_at timestamptz NOT NULL,
        PRIMARY KEY (key_id, asset)
      );
    `,
  },
  {
    id: 18,
    name: "usage_outcomes",
    // How a key's checks ended and when the newest one was (TF.25), for the owner's
    // dashboard: counts per day, never the checks themselves (ADR-0016 point 5). NULL on the
    // days before this migration: not counted, which is not the same as none.
    sql: `
      ALTER TABLE usage_daily
        ADD COLUMN cautions integer CHECK (cautions >= 0),
        ADD COLUMN blocks integer CHECK (blocks >= 0),
        ADD COLUMN last_at timestamptz;
    `,
  },
  {
    id: 19,
    name: "paid_plans",
    // The paid plans' monthly checks (D13; the sums are in docs/PRODUCT.md §4). Nobody is put
    // on one until billing exists (TP.10); the owner can with `keys plan`. The threat feed is
    // sold on its own, so no plan of checks opens it.
    sql: `
      INSERT INTO plans (name, monthly_checks, per_minute) VALUES
        ('starter', 20000, 60),
        ('builder', 60000, 120),
        ('growth', 250000, 300),
        ('scale', 1000000, 600);
    `,
  },
  {
    id: 20,
    name: "terms_acceptances",
    // Which version of the terms and the privacy notice an account accepted, and when
    // (ADR-0037). One row per version, never changed: it is the proof.
    sql: `
      CREATE TABLE terms_acceptances (
        account_id uuid NOT NULL REFERENCES accounts (id),
        version text NOT NULL,
        accepted_at timestamptz NOT NULL,
        PRIMARY KEY (account_id, version)
      );
    `,
  },
  {
    id: 21,
    name: "account_plans",
    // The plan belongs to the account and all its keys share its limits (TP.7b): counted per
    // key, five keys made Free five times as large. An account takes the largest plan one of
    // its live keys was on. A key without an account keeps the plan in its own row.
    sql: `
      ALTER TABLE accounts ADD COLUMN plan text NOT NULL DEFAULT 'free' REFERENCES plans (name);
      UPDATE accounts a SET plan = best.plan
      FROM (
        SELECT DISTINCT ON (k.account_id) k.account_id, k.plan
        FROM api_keys k JOIN plans p ON p.name = k.plan
        WHERE k.account_id IS NOT NULL AND k.revoked_at IS NULL
        ORDER BY k.account_id, p.monthly_checks DESC NULLS FIRST
      ) best
      WHERE best.account_id = a.id;
    `,
  },
  {
    id: 22,
    name: "check_log_by_key",
    // The dashboard's live view asks for an account's newest checks every few seconds (ADR-0040).
    sql: "CREATE INDEX check_log_key_id ON check_log (key_id, id) WHERE key_id IS NOT NULL;",
  },
  {
    id: 23,
    name: "subscriptions",
    // What an account pays for (TP.10), as the payment provider last told it. No name, card or
    // address: the provider keeps those. The account's plan is set from these rows.
    sql: `
      CREATE TABLE subscriptions (
        id text PRIMARY KEY,
        account_id uuid NOT NULL REFERENCES accounts (id),
        customer_id text NOT NULL,
        plan text NOT NULL REFERENCES plans (name),
        status text NOT NULL
          CHECK (status IN ('trialing', 'active', 'past_due', 'paused', 'canceled')),
        renews_at timestamptz,
        ends_at timestamptz,
        occurred_at timestamptz NOT NULL
      );
      CREATE INDEX subscriptions_account ON subscriptions (account_id);
    `,
  },
];
