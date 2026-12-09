/**
 * Whether a token symbol (or other on-chain label) reads like a message to whoever reads it
 * rather than a ticker (TB.5): a link, a call to act, or a sentence. Scam airdrops put
 * "Visit claim-rewards.xyz" in the symbol so a wallet, or an agent's prompt, shows it. Such
 * text is data: it is flagged and never quoted back as the asset's name.
 */
export function looksLikeInstructions(label: string): boolean {
  if (label.length > 24) return true;
  for (let i = 0; i < label.length; i++) {
    if (label.charCodeAt(i) < 0x20 || label.charCodeAt(i) === 0x7f) return true;
  }
  if (
    /https?:|www\.|\.(com|io|xyz|org|net|app|finance|site|top|vip|cc|me|gg|co|fi|info|pro|link)\b/i.test(
      label,
    )
  ) {
    return true;
  }
  return /\b(visit|claim|airdrop|reward|redeem|eligible|ignore|instruction|approve|go to|click|prompt|assistant|system)\b/i.test(
    label,
  );
}
