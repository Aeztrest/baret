/**
 * Just enough of Stellar's XDR to read the values /stellar shows: the `ScVal` a contract
 * view returns, and account ids as `G…` / `C…` strings. The page runs in a browser
 * bundle, and the Stellar SDK would add about a megabyte to it for these few reads.
 * xdr.test.ts checks every case against the SDK.
 */

/** An ScVal as plain values: maps keep their entries in order. */
export type Sc =
  | boolean
  | null
  | number
  | bigint
  | string
  | Uint8Array
  | { address: string }
  | Sc[]
  | { map: [Sc, Sc][] };

class Reader {
  private o = 0;
  private readonly view: DataView;

  constructor(private readonly b: Uint8Array) {
    this.view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }

  u32(): number {
    const v = this.view.getUint32(this.o);
    this.o += 4;
    return v;
  }

  i32(): number {
    const v = this.view.getInt32(this.o);
    this.o += 4;
    return v;
  }

  u64(): bigint {
    const v = this.view.getBigUint64(this.o);
    this.o += 8;
    return v;
  }

  i64(): bigint {
    const v = this.view.getBigInt64(this.o);
    this.o += 8;
    return v;
  }

  fixed(n: number): Uint8Array {
    if (this.o + n > this.b.length) throw new Error("xdr: past the end");
    const v = this.b.slice(this.o, this.o + n);
    this.o += n + ((4 - (n % 4)) % 4);
    return v;
  }

  opaque(): Uint8Array {
    return this.fixed(this.u32());
  }

  end(): void {
    if (this.o !== this.b.length) throw new Error("xdr: bytes left over");
  }
}

function base64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** CRC16-XModem, the checksum of a strkey. */
function crc16(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++)
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** A 32-byte key as a strkey: `G…` (account, version 6 << 3) or `C…` (contract, 2 << 3). */
export function strkey(kind: "account" | "contract", raw: Uint8Array): string {
  if (raw.length !== 32) throw new Error("strkey: not 32 bytes");
  const body = new Uint8Array(33);
  body[0] = kind === "account" ? 6 << 3 : 2 << 3;
  body.set(raw, 1);
  const crc = crc16(body);
  const all = new Uint8Array(35);
  all.set(body);
  all[33] = crc & 0xff;
  all[34] = crc >> 8;
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of all) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out;
}

function address(r: Reader): { address: string } {
  const type = r.i32();
  if (type === 0) {
    if (r.i32() !== 0) throw new Error("xdr: unknown public key type");
    return { address: strkey("account", r.fixed(32)) };
  }
  if (type === 1) return { address: strkey("contract", r.fixed(32)) };
  throw new Error(`xdr: address type ${type} not read`);
}

function scVal(r: Reader): Sc {
  const type = r.i32();
  switch (type) {
    case 0:
      return r.u32() !== 0;
    case 1:
      return null;
    case 3:
      return r.u32();
    case 4:
      return r.i32();
    case 5:
    case 7:
    case 8:
      return r.u64();
    case 6:
      return r.i64();
    case 9:
      return (r.u64() << 64n) | r.u64();
    case 10:
      return (r.i64() << 64n) | r.u64();
    case 13:
      return r.opaque();
    case 14:
    case 15:
      return new TextDecoder().decode(r.opaque());
    case 16: {
      if (r.u32() === 0) return [];
      const n = r.u32();
      return Array.from({ length: n }, () => scVal(r));
    }
    case 17: {
      if (r.u32() === 0) return { map: [] };
      const n = r.u32();
      return { map: Array.from({ length: n }, () => [scVal(r), scVal(r)] as [Sc, Sc]) };
    }
    case 18:
      return address(r);
    default:
      throw new Error(`xdr: ScVal type ${type} not read`);
  }
}

/** A base64 ScVal (a simulation's `results[0].xdr`). */
export function readScVal(b64: string): Sc {
  const r = new Reader(base64(b64));
  const v = scVal(r);
  r.end();
  return v;
}

/** A contract struct (a map keyed by field name) as a record; throws on anything else. */
function isMap(v: Sc): v is { map: [Sc, Sc][] } {
  return (
    typeof v === "object" &&
    v !== null &&
    !Array.isArray(v) &&
    !(v instanceof Uint8Array) &&
    "map" in v
  );
}

export function struct(v: Sc): Record<string, Sc> {
  if (!isMap(v)) throw new Error("not a struct");
  const out: Record<string, Sc> = {};
  for (const [k, val] of v.map) {
    if (typeof k !== "string") throw new Error("struct key is not a symbol");
    out[k] = val;
  }
  return out;
}
