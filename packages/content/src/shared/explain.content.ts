/**
 * The plain-words block: a language model's reading of a verdict, shown under
 * Baret's own findings. The model is named nowhere: it can change (ADR-0034).
 *
 * The byline says who wrote it and that it cannot change the verdict (D-028):
 * the server copies the decision from Baret, the model only words it. The
 * language names are the three the /v1/explain route accepts.
 */
export const explain = {
  title: "In plain words",
  byline:
    "Written by a language model from Baret's findings. It explains the verdict and cannot change it.",
  languageLabel: "Language",
  languages: { en: "English", tr: "Turkish", zh: "Chinese" },
  loading: "Writing it in plain words...",
  unavailable: "The explanation is not available right now. Try again in a minute.",
} as const;

export type ExplainContent = typeof explain;
