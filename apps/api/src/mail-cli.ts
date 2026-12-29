/**
 * `pnpm --filter @baret/api mail-samples <to>`: sends one of each e-mail Baret writes, filled
 * with sample values, so the owner can read them in a real inbox after changing the copy.
 * Reads BARET_ZEPTOMAIL_TOKEN (and BARET_ZEPTOMAIL_URL, BARET_MAIL_FROM) from the shell or
 * apps/api/.env. The links carry a made-up token: they open nothing.
 */
import { getChain } from "@baret/chains";
import type { Approval } from "@baret/store";
import { z } from "zod";
import {
  approvalMail,
  capAlertMail,
  confirmMail,
  type Mail,
  welcomeMail,
  zeptoMailer,
} from "./owner-mail.js";

const env = z
  .object({
    BARET_ZEPTOMAIL_TOKEN: z.string().min(1, "set BARET_ZEPTOMAIL_TOKEN (apps/api/.env)"),
    BARET_ZEPTOMAIL_URL: z.string().url().optional(),
    BARET_MAIL_FROM: z.email().default("approvals@usebaret.com"),
  })
  .parse(process.env);
const to = z.email("usage: mail-samples <e-mail address>").parse(process.argv[2]);

const SITE = "https://usebaret.com";
const TOKEN = "sample-token-opens-nothing-000000000000000";
const usdc = getChain("eip155:10143")?.usdc?.id as string;
const approval: Approval = {
  id: "00000000-0000-4000-8000-000000000000",
  keyId: "sample",
  terms: {
    chain: "eip155:10143",
    asset: usdc,
    payTo: "0x2222222222222222222222222222222222222222",
    amount: "2500000",
    origin: "https://shop.example",
    scheme: "exact",
  },
  status: "pending",
  createdAt: new Date(),
  expiresAt: new Date(Date.now() + 15 * 60_000),
};

const samples: Mail[] = [
  welcomeMail(to, "octo", SITE),
  confirmMail(to, "octo", SITE, TOKEN),
  approvalMail(to, approval, "pilot agent", SITE, TOKEN),
  capAlertMail(
    to,
    {
      keyId: "sample",
      keyLabel: "pilot agent",
      chain: "eip155:10143",
      asset: usdc,
      spent: "82500000",
      cap: "100000000",
    },
    SITE,
  ),
].map((m) => ({ ...m, subject: `[Sample] ${m.subject}` }));

const mailer = zeptoMailer({
  token: env.BARET_ZEPTOMAIL_TOKEN,
  from: env.BARET_MAIL_FROM,
  ...(env.BARET_ZEPTOMAIL_URL ? { url: env.BARET_ZEPTOMAIL_URL } : {}),
});
for (const m of samples) {
  await mailer.send(m);
  process.stdout.write(`sent: ${m.subject}\n`);
}
