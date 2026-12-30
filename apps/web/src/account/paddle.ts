import type { Billing } from "./api.js";

/**
 * Paddle's checkout (TP.10). Its script takes card details, so Paddle serves it itself and it
 * cannot be bundled. It is loaded only when an owner is about to pay, never with a page.
 */
const SRC = "https://cdn.paddle.com/paddle/v2/paddle.js";

interface PaddleJs {
  Environment: { set(name: "sandbox"): void };
  Initialize(options: { token: string; eventCallback(e: { name?: string }): void }): void;
  Checkout: { open(options: { transactionId: string; settings: object }): void };
}
declare global {
  interface Window {
    Paddle?: PaddleJs;
  }
}

let ready: Promise<PaddleJs> | null = null;
/** Who hears about the open checkout. Paddle takes one listener, at the start. */
let onEvent: (name: string) => void = () => {};

function load(billing: Pick<Billing, "environment" | "clientToken">): Promise<PaddleJs> {
  ready ??= new Promise<PaddleJs>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SRC;
    script.onload = () => {
      const paddle = window.Paddle;
      if (!paddle) return reject(new Error("Paddle did not start"));
      if (billing.environment === "sandbox") paddle.Environment.set("sandbox");
      paddle.Initialize({
        token: billing.clientToken,
        eventCallback: (e) => onEvent(e.name ?? ""),
      });
      resolve(paddle);
    };
    script.onerror = () => {
      script.remove();
      reject(new Error("Paddle did not load"));
    };
    document.head.append(script);
  });
  // Blocked or offline: the next click tries again.
  ready.catch(() => {
    ready = null;
  });
  return ready;
}

/**
 * Opens the checkout of a transaction the API made. Without one, Paddle opens the one named in
 * the address (`_ptxn`), which is how its payment links reach this page.
 */
export async function openCheckout(
  billing: Pick<Billing, "environment" | "clientToken">,
  transactionId: string | null,
  heard: (name: string) => void,
): Promise<void> {
  onEvent = heard;
  const paddle = await load(billing);
  if (transactionId) {
    paddle.Checkout.open({
      transactionId,
      settings: { displayMode: "overlay", theme: "light", locale: "en" },
    });
  }
}
