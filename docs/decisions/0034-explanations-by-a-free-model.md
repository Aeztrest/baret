# 0034 — Verdicts in plain words, by a free model that sees no request

Status: Accepted (the owner asked for a free provider on 2026-12-30, D5; the provider and the limits below are Claude's choice)
Date: 2026-12-30
Deciders: Ezgin (owner)

## Context

`packages/content` has a sentence for every finding code, in English. A reader who is not technical, or reads another language, is helped by one short text about the whole verdict. The client for it (`packages/web-ui` `PlainWords`) existed; the route did not, because no provider was chosen (D5).

A model brings three risks: it can contradict the verdict, a token's name or a site's text can steer it, and a customer's request can leave Baret.

## Decision

1. **The model gets the decision, the finding codes and Baret's own sentences, and nothing else.** Values stay as names in brackets (`[spender]`). No address, amount, token name, site or request reaches it, so there is nothing private to leak and nothing an attacker wrote to obey.
2. **The decision is copied from the verdict.** The answer is checked against a schema, and one that holds a link, or a number the model was not given, is refused. The client shows Baret's own findings first and says a model wrote the text.
3. **A verdict with no findings is not explained.** Asked about one, the model promised safety Baret never stated ("Proceed with confidence", "all transaction data verified").
4. **Every failure is `explain_unavailable`** and the client then shows nothing. The verdict never waits for it.
5. **Provider-neutral code, a free provider now.** Any OpenAI-compatible endpoint (`LLM_*`). For now Cloudflare Workers AI with `@cf/openai/gpt-oss-120b`: 10,000 neurons a day are free, measured at about 28 neurons an explanation, so about 350, and its documentation says content is not used for training (read 2026-12-30).
6. **At most 200 model calls a day**, and verdicts with the same decision and codes share one answer per language. A caller can only have its own verdicts explained.

## Consequences

- The text is general: it says "the spender", not which one. The findings beside it carry the values.
- The wording of a model cannot be proven right. In a wrong case the verdict and Baret's sentences still stand above it.
- Verdict ids and answers live in memory, so after a restart an old verdict is `verdict_unknown`.
- Tried against Cloudflare on 2026-12-30. `gpt-oss-20b` was cheaper and failed too often; `mistral-small-3.1` and `llama-3.3-70b` read worse in Turkish. The request asks for `reasoning_effort: "low"`; an endpoint that refuses that field needs a code change.

## Alternatives considered

- **Gemini's free tier.** Its content is used for training.
- **Groq's free tier.** Its published limits were unclear, and its page did not say whether content is used for training.
- **A paid model.** Better words, a bill before there is income. Changing to one is three variables.
- **Sending the whole verdict.** A more exact text, with all three risks above.
