import { hexToBytes, isHex } from "viem";

/**
 * The text a `personal_sign` request shows, or null when its bytes are not readable text.
 * Unreadable bytes (a 32-byte hash, an encoded order) can stand for anything, including a
 * transaction: that is blind signing, and it is never read as harmless.
 */
export function messageText(data: string): string | null {
  if (!isHex(data, { strict: true })) return data;
  if (data.length % 2 !== 0) return null;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(hexToBytes(data));
    return readable(text) ? text : null;
  } catch {
    return null;
  }
}

/** No control characters other than tab, line feed and carriage return: text a person reads. */
function readable(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || c === 0x7f) return false;
  }
  return true;
}
