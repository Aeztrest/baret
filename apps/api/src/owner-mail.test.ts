import { getChain } from "@baret/chains";
import type { Approval } from "@baret/store";
import { describe, expect, it } from "vitest";
import {
  approvalMail,
  emailNotifier,
  type Mail,
  OwnerUnreachableError,
  zeptoMailer,
} from "./owner-mail.js";

/** E-mail to owners (TB.24g-2). */
const USDC = getChain("eip155:10143")?.usdc?.id as string;
const approval: Approval = {
  id: "6f1c2a52-6a54-4f3e-9d0b-5d0a0f6b9e11",
  keyId: "k1",
  terms: {
    chain: "eip155:10143",
    asset: USDC,
    payTo: "0x00000000000000000000000000000000000000b2",
    amount: "2500000",
    origin: "https://shop.example",
    scheme: "exact",
  },
  status: "pending",
  createdAt: new Date("2027-01-15T08:00:00Z"),
  expiresAt: new Date("2027-01-15T08:15:00Z"),
};
const TOKEN = "A".repeat(43);

describe("zeptoMailer", () => {
  it("posts the mail with the key under its scheme word, once", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response("{}", { status: 201 });
    }) as unknown as typeof globalThis.fetch;
    const mail: Mail = { to: "o@example.com", subject: "s", text: "t", html: "<p>h</p>" };
    await zeptoMailer({ token: "abc", from: "approvals@usebaret.com", fetch }).send(mail);
    await zeptoMailer({
      token: "Zoho-enczapikey abc",
      from: "a@b.co",
      fetch,
      url: "https://x.test/e",
    }).send(mail);
    expect(calls[0]?.url).toBe("https://api.zeptomail.eu/v1.1/email");
    expect(calls[1]?.url).toBe("https://x.test/e");
    for (const c of calls) {
      expect(new Headers(c.init.headers).get("authorization")).toBe("Zoho-enczapikey abc");
    }
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      from: { address: "approvals@usebaret.com", name: "Baret" },
      to: [{ email_address: { address: "o@example.com" } }],
      subject: "s",
      textbody: "t",
      htmlbody: "<p>h</p>",
    });
  });

  it("throws when the service refuses", async () => {
    const fetch = (async () =>
      new Response("bad key", { status: 401 })) as unknown as typeof globalThis.fetch;
    await expect(
      zeptoMailer({ token: "x", from: "a@b.co", fetch }).send({
        to: "o@e.co",
        subject: "",
        text: "",
        html: "",
      }),
    ).rejects.toThrow(/401/);
  });
});

describe("the approval e-mail", () => {
  it("shows the terms in the asset's units and links with the token in the fragment", () => {
    const m = approvalMail(
      "o@example.com",
      approval,
      "pilot <b>agent</b>",
      "https://usebaret.com",
      TOKEN,
    );
    expect(m.subject).toBe("Approve a payment of 2.5 USDC to shop.example?");
    expect(m.text).toContain(`https://usebaret.com/approve#${TOKEN}`);
    expect(m.text).toContain("0x00000000000000000000000000000000000000b2");
    expect(m.text).toContain("2027-01-15 08:15 UTC");
    expect(m.html).toContain("pilot &#60;b&#62;agent&#60;/b&#62;");
    expect(m.html).not.toContain("<b>agent</b>");
  });

  it("keeps an unknown asset in base units", () => {
    const m = approvalMail(
      "o@example.com",
      { ...approval, terms: { ...approval.terms, asset: "eip155:10143/erc20:0xdead" } },
      "k",
      "https://usebaret.com",
      TOKEN,
    );
    expect(m.subject).toContain("2500000 base units of eip155:10143/erc20:0xdead");
  });
});

describe("emailNotifier", () => {
  it("mails the key owner's confirmed address, and throws when there is none", async () => {
    const sent: Mail[] = [];
    const notifier = (to: string | null) =>
      emailNotifier({
        mailer: { send: async (m) => void sent.push(m) },
        siteUrl: "https://usebaret.com",
        ownerEmail: async () => to,
      });
    await notifier("o@example.com").notify({ approval, keyLabel: "k", token: TOKEN });
    expect(sent.map((m) => m.to)).toEqual(["o@example.com"]);
    await expect(
      notifier(null).notify({ approval, keyLabel: "k", token: TOKEN }),
    ).rejects.toBeInstanceOf(OwnerUnreachableError);
  });
});
