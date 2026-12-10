# 0025 — Public lists the API fetches into its store

Status: Proposed (the owner decided on 2026-12-09 that the list is kept in the store; the refresh times and the 72-hour fail-closed line wait for the owner's review)
Date: 2026-12-11
Deciders: Ezgin (owner)

## Context
Baret's reported list (ADR-0021) is kept as data in `packages/chains`, and the repository is public under MIT. A list can live there only if its licence allows it. The OFAC SDN list does: it is a US government work (TB.2).

Most useful scam lists do not allow it. ScamSniffer's public blacklist, for example, is GPL-3.0: 2,530 EVM addresses of wallet drainers and phishing operators on 2026-12-10. On 2026-12-09 the owner decided that ScamSniffer's database is fetched by the server and kept in the store, never committed. TB.19 asks for one pipeline that records, for every such list:
- the source, licence and date;
- the confidence;
- a scheduled refresh;
- removal when the source drops an entry.

Such a list changes while the API runs, and it can go missing or old. That raises a question the fixed list never had: what does a verdict mean when the fetched list is not there?

## Decision
1. **A fetched list is configured, not discovered.** `BARET_REPORTED_FEEDS` names the lists to fetch, from `FEED_SOURCES` in `apps/api/src/reported-feed.ts`. Each entry gives:
   - the URL;
   - the SPDX licence;
   - the family;
   - the reason code (`SCAMSNIFFER_BLACKLIST`);
   - the confidence;
   - a parser;
   - a minimum size.

   Setting the variable needs `DATABASE_URL`, and the API refuses to start otherwise. It is off by default, so local runs and tests are unchanged.
2. **The list is kept in the store.** The tables are `reported_sources` and `reported_entries` (migration 13):
   - an address the source drops keeps its row with `removed_at`, so the history stays, and it stops blocking;
   - an address the source lists again is restored;
   - one instance writes at a time (an advisory lock).

   The data never enters the repository.
3. **When a list is fetched:** every 6 hours. Each instance reads the lists from the store into memory every 30 minutes, and every minute while a list is missing. A verdict never waits on the database.
4. **A suspicious answer is refused, not applied.** The list stays as it was and the error is recorded in `reported_sources.error`. An answer is refused when:
   - it is not JSON;
   - it has fewer addresses than the minimum (1,000 for ScamSniffer);
   - it is less than half of the last good list.
5. **Fail-closed by data age.** A configured list that has never loaded, or whose last good fetch is more than 72 hours old, makes the reported-list source throw. The verdict then names `reported-list` as `unavailable`, and the blocklist rules fail closed (`REPUTATION_DATA_UNAVAILABLE`), as for an unreachable on-chain registry. In practice:
   - in the first seconds after a start, EVM verdicts on that API are blocked until the store answers;
   - a database outage blocks them only after 72 hours.

   Turning the variable off removes the dependency.
6. **The fixed list wins on overlap.** An address on both keeps its fixed reason (`SANCTIONED` over `SCAMSNIFFER_BLACKLIST`). A fetched entry is a blocklist entry like any reported one (severity 4, `KNOWN_MALICIOUS_ADDRESS`, `registry.reasonCode` naming the list). The words for each reason are in `packages/content` (`bodyReasons`).
7. **Only chains without an on-chain registry read the fetched lists**, as with the fixed list (ADR-0021). NEAR's lists stay fixed: no NEAR source is fetched yet.

## Consequences
- **Coverage.** Ethereum, Base and Monad mainnet now block about 2,500 more addresses wherever the list is on. Staging turns it on in `render.yaml`. Benchmark: `eth-eth-to-scamsniffer`.
- **Licence.** Verdicts name the list through the reason code, which credits the source. Baret does not redistribute the list. The threat feed (`GET /v1/threats`, TP.12) counts addresses that verdicts named, so an address blocked only because ScamSniffer lists it would appear there as `blocklisted`. Before the feed is sold to an outside customer (it already waits for TP.13), such indicators must be left out or the licence question answered (TB.19b).
- **Removal.** Removal follows the source within 6 hours. A wrongly listed address is fixed at the source, not here.
- **New lists.** A list is one entry in `FEED_SOURCES`, plus its reason code's sentence in content and a benchmark case.

## Alternatives considered
- **Commit the GPL list to the repository.** Rejected by the owner: the repository is MIT.
- **Look up the source on every request.** Rejected: it adds latency, makes a third party a dependency of every verdict, and leaks the addresses checked.
- **Ignore a missing fetched list (fail open).** Rejected: the verdict would claim a check it did not make (hard rule 3).
- **Block from the first missing fetch.** Rejected: one failed download of a list published with a delay anyway would block every EVM verdict. 72 hours of age is the line.
