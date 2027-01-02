/**
 * dist/llms-full.txt: the guides, the x402 page and the prices as plain text, for an AI assistant
 * that reads a site's text instead of its pages (llmstxt.org). Made from the same copy at build
 * time, so it cannot say anything the pages do not.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { guides } from "../../../packages/content/src/web/guides.content.ts";
import { pricing } from "../../../packages/content/src/web/pricing.content.ts";
import { x402 } from "../../../packages/content/src/web/x402.content.ts";

/** The sample files of a guide for an agent framework (src/docs/agent-samples.ts). */
const code = (key) =>
  [
    ["Python", "py"],
    ["TypeScript", "ts"],
  ]
    .map(([label, ext]) => {
      const file = join(import.meta.dirname, `../src/docs/agents/${key}.${ext}.txt`);
      return `${label}:\n\n\`\`\`${ext}\n${readFileSync(file, "utf8").trimEnd()}\n\`\`\``;
    })
    .join("\n\n");
const items = (list) => list.map((i) => `- ${i.name}: ${i.body}`).join("\n");
const questions = ({ title, items: list }) =>
  `### ${title}\n\n${list.map(({ q, a }) => `Q: ${q}\nA: ${a}`).join("\n\n")}`;
const table = ({ columns, rows }) =>
  rows
    .map(({ name, source, cells }) => {
      const facts = cells.map((c, i) => `${columns[i + 1]}: ${c}`).join(" ");
      return `- ${name}. ${facts}${source ? ` (source: ${source})` : ""}`;
    })
    .join("\n");
const section = (s) =>
  [
    `### ${s.title}`,
    s.body,
    s.code && code(s.code),
    s.items && items(s.items),
    s.table && table(s.table),
  ]
    .filter(Boolean)
    .join("\n\n");

export function llmsFull(site) {
  const guide = (key) => {
    const g = guides[key];
    return [
      `## ${g.title}`,
      `${site}${guides.more.links[key]?.href ?? "/about"} (updated ${g.updated})`,
      g.body,
      ...g.sections.map(section),
      questions(g.questions),
    ].join("\n\n");
  };
  const x = [
    `## ${x402.title}`,
    `${site}/x402 (updated ${x402.updated})`,
    x402.body,
    ...[x402.how, x402.problems, x402.rules, x402.limits].map(section),
    questions(x402.questions),
  ].join("\n\n");
  const plans = pricing.plans
    .map((p) => `- ${p.name}: ${p.price} ${pricing.month}. ${p.body} ${p.open ? "" : pricing.soon}`)
    .map((line) => line.trimEnd())
    .join("\n");
  const price = [
    "## Pricing",
    `${site}/pricing`,
    pricing.body,
    plans,
    questions(pricing.questions),
  ].join("\n\n");
  return `${["# Baret", guide("about"), guide("security"), guide("limits"), guide("langchain"), guide("openaiAgents"), guide("claudeAgent"), guide("agentkit"), x, guide("compare"), price].join("\n\n")}\n`;
}
