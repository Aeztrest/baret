import langchainPython from "./agents/langchain.py.txt?raw";
import langchainTs from "./agents/langchain.ts.txt?raw";

/**
 * The code on the guides for agent frameworks. Text files, because it is shown and not part of
 * this app; scripts/llms-full.mjs reads the same files.
 *
 * Each sample was run as it stands (the wallet's own signing aside) with a scripted model in
 * place of a paid one: an ordinary transfer is sent, a listed thief's address and a dead API are
 * not. Run them again when a framework's major version changes.
 */
export const agentSamples = {
  langchain: [
    { id: "python", label: "Python", code: langchainPython.trimEnd() },
    { id: "ts", label: "TypeScript", code: langchainTs.trimEnd() },
  ],
} as const;
