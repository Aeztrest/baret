import agentkitPython from "./agents/agentkit.py.txt?raw";
import agentkitTs from "./agents/agentkit.ts.txt?raw";
import claudePython from "./agents/claude-agent-sdk.py.txt?raw";
import claudeTs from "./agents/claude-agent-sdk.ts.txt?raw";
import langchainPython from "./agents/langchain.py.txt?raw";
import langchainTs from "./agents/langchain.ts.txt?raw";
import openaiPython from "./agents/openai-agents.py.txt?raw";
import openaiTs from "./agents/openai-agents.ts.txt?raw";

const tabs = (python: string, ts: string) => [
  { id: "python", label: "Python", code: python.trimEnd() },
  { id: "ts", label: "TypeScript", code: ts.trimEnd() },
];

/**
 * The code on the guides for agent frameworks. Text files, because it is shown and not part of
 * this app; scripts/llms-full.mjs reads the same files.
 *
 * Each sample was run as it stands (the wallet's own signing aside) with a scripted model in
 * place of a paid one: an ordinary transfer is sent, a listed thief's address and a dead API are
 * not. Run them again when a framework's major version changes.
 */
export const agentSamples = {
  langchain: tabs(langchainPython, langchainTs),
  "openai-agents": tabs(openaiPython, openaiTs),
  "claude-agent-sdk": tabs(claudePython, claudeTs),
  agentkit: tabs(agentkitPython, agentkitTs),
};
