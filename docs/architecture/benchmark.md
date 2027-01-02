# Baret Bench

Status: **in progress** (protocol and scoring in code; replay at a pinned block, the held-out set and the results page are open: TB.15a–TB.15c)
Last verified: 2026-12-09

Baret Bench measures how often Baret's verdicts are right. It uses real transactions whose answer a person can check, never Baret's own word. It is meant to be public: the cases, how they are labelled, and the results of each release (D16, `docs/STRATEGY.md`). The harness came first, as TP.23 (`docs/architecture/api.md`, "Benchmark"). This doc is the protocol around it.

## Cases

The public set is `apps/api/benchmark/cases.json`. The schema is `benchCaseSchema` in `apps/api/src/benchmark.ts`. Each case has:

| Field | Meaning |
|---|---|
| `id` | Stable, lower-case. Never reused for a different transaction. |
| `chain` | CAIP-2. Mainnet where Baret serves the chain; testnet only for chains Baret serves only on testnet. |
| `kind` | `harmful`: a careful person who understood the effect would refuse to sign. `benign`: ordinary activity they would sign. |
| `title`, `why` | What the transaction does, and why that answer is the right one, in words a reviewer can check. |
| `expect.decision` | The decisions that count as right. More than one only where reasonable people differ (an approval to Permit2 may be `safe` or `caution`). |
| `expect.codes`, `expect.notCodes` | Finding codes the verdict must name, and must not name. A right decision for the wrong reason is scored apart. |
| `source` | Optional: `txHash` it replays, `block` it was labelled at, `incident` (a public write-up). Required for replayed incidents. |
| `body` | The `POST /v1/analyze` body. |

## Labelling rules

1. **Real state only.** Use real contracts and real accounts. Never use Baret's demo sites or a staged attack built for a demo.
2. **Label from the effect, not from Baret.** Decide the expected answer before running Baret on the case. Write the reason in `why`. If Baret disagrees, either Baret is wrong (a finding to fix) or the label is wrong. When the label is wrong, the fix is a commit that says why.
3. **`harmful` needs evidence.** That means a known drainer or an incident write-up, a sanctions entry, or an effect that takes value with nothing back. A strange-looking transaction is not evidence enough.
4. **`caution` is not a hedge.** A harmful case that Baret answers `caution` counts as *flagged*, not *blocked*. A benign case answered `caution` counts as *flagged*. Both show in their own column (below).
5. **Every family covers both kinds.** Each chain in the set has benign and harmful cases. A test enforces this.
6. **Changing a case changes the set.** Editing an expectation, adding a case or removing one changes the set's fingerprint. A published result is valid only for the fingerprint it names.

## Held-out set

Cases that are public can be tuned to. The held-out set is kept **out of this repository**, which is public, so that the detectors are not written against it. It uses the same schema.

The rules for it:
- It is labelled under the rules above, where possible by someone other than the author of the detector it tests.
- It is run with `--held-out <file>` (repeatable) and reported apart from the public set.
- Its ids must not collide with the public set's.
- `.gitignore` keeps `apps/api/benchmark/held-out*.json` out of commits.
- Its cases are never published. Its fingerprint and its results are published.

## Scoring

The scoring lives in `apps/api/src/benchmark.ts` and the command in `apps/api/src/benchmark-cli.ts`:

```
pnpm --filter @baret/api benchmark --api <url> [--held-out <file>]... [--only <prefix>] [--out report.json] [--strict]
```

The command produces three things:

- **Per case.** A verdict gets one of four labels:
  - `correct`;
  - `false_positive`: the verdict is stricter than any allowed decision;
  - `false_negative`: it is laxer;
  - `wrong_reason`: the decision is right, but a required code is missing or a forbidden code is named.

  Chains the API does not serve are skipped. Errors count as "without a verdict".
- **Per set.** A fingerprint and a three-way confusion matrix:

  | | safe | caution | blocked |
  |---|---|---|---|
  | benign | ✓ | flagged | blocked (false positive) |
  | harmful | missed | flagged | ✓ |

  The fingerprint is `sha256:` over the cases in canonical JSON, sorted by id, so the order of the file and of its keys does not matter.
- **Rates.** Each rate comes with a 95% Wilson interval, because at a few dozen cases k/n alone claims too much: 47 of 47 still leaves a miss rate of up to about 7.6%. The rates are:
  - harmful blocked;
  - harmful flagged (caution or blocked);
  - harmful missed (safe);
  - benign blocked;
  - benign flagged (caution or blocked).

The matrix and the rates ignore `expect` on purpose. A benign case that the policy is meant to stop still counts as *benign blocked*, because that is what the user meets. One example: an unlimited approval to Permit2 under `balanced` (`eth-usdc-approve-permit2-unlimited`). The per-case labels say whether such a block was intended.

The report (`--out`) holds `bench: [{ split, fingerprint, matrix, rates }]` beside the per-case results. `only` is recorded too: a result made with `--only` is not a result for the whole set. The daily run against production (`.github/workflows/benchmark.yml`) writes the matrix and the rates to its summary.

## Known limits

- **Cases are simulated at the latest block, not at `source.block`.** State changes under them: a balance moves, an account ages, a list gains an entry. A case can then flip for a reason that is not a change in Baret. `pinnedAt` in each verdict says which block was used. Replaying at a block needs an archive node and a request field for it (TB.15a).
- **The set is small.** The public set has a few dozen cases, so the intervals are wide. The goal is about 300 harmful and 3,000 benign cases, grown by replaying public incidents at their block (TB.15c).
- **No results page yet.** Results are published per release on the web in TB.15b.

## On the site

`/benchmark` and the landing show one full public run. To publish a newer one: `gh run download <run id> -n benchmark-report -D <dir>`, then `node apps/web/scripts/benchmark-data.mjs <dir>/benchmark.json`, and commit the two JSON files. A partial run is refused.
