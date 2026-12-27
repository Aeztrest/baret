import { common } from "@baret/content";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import type { JSX } from "react";
import { PageHero } from "../shared/PageHero.js";

/** The 404: what happened, and the two ways on. RootLayout marks the page noindex. */
export function Component(): JSX.Element {
  const { notFound, actions } = common;
  return (
    <PageHero
      id="not-found"
      title={notFound.title}
      body={notFound.body}
      actions={
        <>
          <LinkButton
            href={notFound.back.href}
            label={notFound.back.label}
            variant="primary"
            size="lg"
          />
          <LinkButton href="/showcase" label={actions.openShowcase} size="lg" />
        </>
      }
    />
  );
}
