import { pricing } from "@baret/content";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { T } from "@baret/web-ui/lib/type";
import type { JSX } from "react";
import { PageHero } from "../shared/PageHero.js";
import { Card } from "../site/Card.js";

/** /pricing (TF.4). The open plan is the dark column; planned plans carry no action. */
export function Component(): JSX.Element {
  const { plans, licence, questions } = pricing;
  return (
    <>
      <PageHero title={pricing.title} body={pricing.body} />
      <section className="wrap pt-12" aria-label={pricing.title}>
        <ul className="plans">
          {plans.map((plan) => (
            <li key={plan.id}>
              <Card className="plan" data-open={plan.open || undefined}>
                <h2 className={T.h3}>{plan.name}</h2>
                <p className="plan-price">
                  {plan.price} <small>{pricing.month}</small>
                </p>
                <div>
                  <p className="mb-4">{plan.body}</p>
                  <ul>
                    {plan.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
                {plan.action ? (
                  <LinkButton
                    href={plan.action.href}
                    label={plan.action.label}
                    variant="primary"
                    fullOnPhone
                  />
                ) : (
                  <p className="plan-soon">{pricing.soon}</p>
                )}
              </Card>
            </li>
          ))}
        </ul>
        <p className="mt-6">{pricing.tax}</p>
        <div className="price-line mt-12 !mb-0">
          <div>
            <h2 className={T.h3Large}>{licence.title}</h2>
            <p className="mt-1 font-semibold">{licence.price}</p>
          </div>
          <p className={T.body}>{licence.body}</p>
          <LinkButton href={licence.action.href} label={licence.action.label} newTab />
        </div>
      </section>
      <section className="wrap section" aria-labelledby="questions-title">
        <h2 id="questions-title" className={`${T.h2} mb-8`}>
          {questions.title}
        </h2>
        <dl className="defs max-w-[62rem]">
          {questions.items.map((item) => (
            <div key={item.q}>
              <dt>{item.q}</dt>
              <dd>{item.a}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}
