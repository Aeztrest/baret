import { CONTROLLER, legal } from "@baret/content";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import { Component as KvkkPage } from "./KvkkPage.js";

it("names who answers for the data and where to write", () => {
  const { container } = render(<KvkkPage />, { wrapper: MemoryRouter });
  expect(container.textContent).toContain(CONTROLLER.name);
  expect(screen.getByRole("link", { name: CONTROLLER.email }).getAttribute("href")).toBe(
    legal.contact.href,
  );
});
