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

/**
 * The same question for a token's full name (TB.5b). A name is longer than a ticker, may be
 * a sentence of its own ("Wrapped liquid staked Ether 2.0") and may be a site ("yearn.finance"),
 * so only a link, or a call to act, makes it a message.
 */
export function nameLooksLikeInstructions(name: string): boolean {
  if (name.length > 80) return true;
  for (let i = 0; i < name.length; i++) {
    if (name.charCodeAt(i) < 0x20 || name.charCodeAt(i) === 0x7f) return true;
  }
  if (/https?:|www\.|\b(t\.me|t\.ly|bit\.ly)\b/i.test(name)) return true;
  if (/\b(visit|claim|redeem|go to|click|eligible|instructions?|assistant|prompt)\b/i.test(name)) {
    return true;
  }
  const site = /[a-z0-9-]\.[a-z]{2,12}\b/i.test(name);
  return site && /(airdrop|reward|bonus|gift|voucher|free|\$ ?\d)/i.test(name);
}
