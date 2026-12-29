import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Hold } from "./Hold.js";

// Without act(), as in a browser: act() would run every effect before the press.
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false));
afterEach(() => vi.unstubAllGlobals());

it("hears a press that comes the moment the button is on the page", async () => {
  const box = document.createElement("div");
  document.body.append(box);
  const onConfirm = vi.fn();
  const pressed = new Promise<void>((resolve) => {
    const seen = new MutationObserver(() => {
      const button = box.querySelector("button");
      if (!button) return;
      seen.disconnect();
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
      resolve();
    });
    seen.observe(box, { childList: true, subtree: true });
  });
  const root = createRoot(box);
  root.render(
    <Hold
      label="Approve"
      done="Sending"
      yes="Yes"
      no="Back"
      tone="approve"
      onConfirm={onConfirm}
    />,
  );
  await pressed;
  await vi.waitFor(() => expect(box.textContent).toContain("Yes"));
  expect(onConfirm).not.toHaveBeenCalled();
  root.unmount();
  box.remove();
});
