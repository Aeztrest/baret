/**
 * @baret/content
 *
 * Every user-facing string in Baret. No markup, no styling, no logic. Today: the shared
 * strings (findings, why a simulation failed, rules, check results, common words, explain) and the web app's pages
 * (web/: landing, showcase). The other web pages, the wallet's and the extension's come with those screens (TASKS.md T2.3, T2.4).
 */
export type { FindingCode } from "@baret/core";
export type { CheckContent } from "./shared/check.content.js";
export { check } from "./shared/check.content.js";
export type { Common } from "./shared/common.content.js";
export { common } from "./shared/common.content.js";
export type { EmailContent } from "./shared/email.content.js";
export { email } from "./shared/email.content.js";
export type { ExplainContent } from "./shared/explain.content.js";
export { explain } from "./shared/explain.content.js";
export type { FindingsContent } from "./shared/findings.content.js";
export { findings } from "./shared/findings.content.js";
export type { PolicyContent } from "./shared/policy.content.js";
export { policy } from "./shared/policy.content.js";
export type { SimulationReasonsContent } from "./shared/reasons.content.js";
export { simulationReasons } from "./shared/reasons.content.js";
export type { AccountContent } from "./web/account.content.js";
export { account } from "./web/account.content.js";
export type { ApproveContent } from "./web/approve.content.js";
export { approve } from "./web/approve.content.js";
export type { BenchmarkContent } from "./web/benchmark.content.js";
export { benchmark } from "./web/benchmark.content.js";
export { claimhub } from "./web/claimhub.content.js";
export type { DemoFrameContent } from "./web/demo.content.js";
export { demoFrame } from "./web/demo.content.js";
export type { DocsContent } from "./web/docs.content.js";
export { API_BASE, docs } from "./web/docs.content.js";
export type { HomeContent } from "./web/home.content.js";
export { home } from "./web/home.content.js";
export type { HubContent } from "./web/hub.content.js";
export { hub } from "./web/hub.content.js";
export { launchpad } from "./web/launchpad.content.js";
export type { LegalContent, LegalSection } from "./web/legal.content.js";
export { legal } from "./web/legal.content.js";
export type { NearContent } from "./web/near.content.js";
export { near } from "./web/near.content.js";
export { novaswap } from "./web/novaswap.content.js";
export { orbityield } from "./web/orbityield.content.js";
export type { AnalysisPanelContent } from "./web/panel.content.js";
export { analysisPanel } from "./web/panel.content.js";
export { pixeldrop } from "./web/pixeldrop.content.js";
export type { PricingContent } from "./web/pricing.content.js";
export { pricing } from "./web/pricing.content.js";
export { scrybe } from "./web/scrybe.content.js";
export type { StellarContent } from "./web/stellar.content.js";
export { stellar } from "./web/stellar.content.js";
export type * from "./web/types.js";
