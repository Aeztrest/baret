import { Address, Keypair, nativeToScVal, StrKey, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { readScVal, strkey, struct } from "./xdr.js";

const b64 = (v: xdr.ScVal) => v.toXDR("base64");

describe("readScVal, against the Stellar SDK", () => {
  it("reads numbers at their full width and sign", () => {
    expect(readScVal(b64(xdr.ScVal.scvU32(4_000_000_000)))).toBe(4_000_000_000);
    expect(readScVal(b64(xdr.ScVal.scvI32(-7)))).toBe(-7);
    expect(readScVal(b64(nativeToScVal(2n ** 64n - 1n, { type: "u64" })))).toBe(2n ** 64n - 1n);
    expect(readScVal(b64(nativeToScVal(-5n, { type: "i64" })))).toBe(-5n);
    for (const v of [0n, 5_000_000n, -1n, 2n ** 100n, -(2n ** 126n)]) {
      expect(readScVal(b64(nativeToScVal(v, { type: "i128" })))).toBe(v);
    }
    expect(readScVal(b64(nativeToScVal(2n ** 127n, { type: "u128" })))).toBe(2n ** 127n);
  });

  it("reads symbols, strings, bytes, bools, void, vectors and maps", () => {
    expect(readScVal(b64(xdr.ScVal.scvSymbol("cap_per_tx")))).toBe("cap_per_tx");
    expect(readScVal(b64(xdr.ScVal.scvString("hi")))).toBe("hi");
    expect(readScVal(b64(xdr.ScVal.scvBytes(Buffer.from([1, 2, 3, 4, 5]))))).toEqual(
      new Uint8Array([1, 2, 3, 4, 5]),
    );
    expect(readScVal(b64(xdr.ScVal.scvBool(true)))).toBe(true);
    expect(readScVal(b64(xdr.ScVal.scvVoid()))).toBeNull();
    expect(readScVal(b64(xdr.ScVal.scvVec([xdr.ScVal.scvU32(1), xdr.ScVal.scvU32(2)])))).toEqual([
      1, 2,
    ]);
    const map = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("a"), val: xdr.ScVal.scvU32(1) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("b"), val: xdr.ScVal.scvVec([]) }),
    ]);
    expect(struct(readScVal(b64(map)))).toEqual({ a: 1, b: [] });
  });

  it("reads account and contract addresses as strkeys", () => {
    const g = Keypair.random().publicKey();
    const c = StrKey.encodeContract(Keypair.random().rawPublicKey());
    expect(readScVal(b64(new Address(g).toScVal()))).toEqual({ address: g });
    expect(readScVal(b64(new Address(c).toScVal()))).toEqual({ address: c });
  });

  it("refuses what it does not read, and trailing bytes", () => {
    expect(() => readScVal(b64(xdr.ScVal.scvLedgerKeyContractInstance()))).toThrow();
    const padded = Buffer.concat([xdr.ScVal.scvU32(1).toXDR(), Buffer.alloc(4)]).toString("base64");
    expect(() => readScVal(padded)).toThrow(/left over/);
    expect(() => struct(1)).toThrow();
  });

  it("encodes strkeys as the SDK does", () => {
    for (let i = 0; i < 20; i++) {
      const k = Keypair.random();
      expect(strkey("account", k.rawPublicKey())).toBe(k.publicKey());
      expect(strkey("contract", k.rawPublicKey())).toBe(StrKey.encodeContract(k.rawPublicKey()));
    }
  });
});
