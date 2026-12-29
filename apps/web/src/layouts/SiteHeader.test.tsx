import { common } from "@baret/content";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SiteHeader } from "./SiteHeader.js";

const { open, close } = common.nav.menu;

function Page() {
  const { pathname } = useLocation();
  return (
    <>
      <SiteHeader pathname={pathname} />
      <main data-testid="main">{pathname}</main>
    </>
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  render(
    <MemoryRouter initialEntries={["/"]}>
      <Page />
    </MemoryRouter>,
  );
});

const shape = () => screen.getByRole("banner").dataset.shape;
const main = () => screen.getByTestId("main");

describe("the header's menu", () => {
  it("switches the page off while open, and Escape gives the button the focus back", () => {
    expect(shape()).toBe("rest");
    fireEvent.click(screen.getByRole("button", { name: open }));
    expect(shape()).toBe("open");
    expect(main().inert).toBe(true);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(shape()).toBe("rest");
    expect(main().inert).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: open }));
  });

  it("closes when one of its links opens a page", () => {
    fireEvent.click(screen.getByRole("button", { name: open }));
    const pages = screen.getByRole("navigation", { name: common.nav.menu.pages });
    const pricing = pages.querySelector<HTMLElement>('a[href="/pricing"]');
    if (!pricing) throw new Error("no pricing link in the menu");
    fireEvent.click(pricing);
    expect(main().textContent).toBe("/pricing");
    expect(main().inert).toBe(false);
    expect(screen.queryByRole("button", { name: close })).toBeNull();
  });
});

describe("the header's shape", () => {
  it("becomes a bar once the page scrolls", () => {
    Object.defineProperty(window, "scrollY", { value: 200, configurable: true });
    fireEvent.scroll(window);
    expect(shape()).toBe("bar");
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
    fireEvent.scroll(window);
    expect(shape()).toBe("rest");
  });
});
