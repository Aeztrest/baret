import { brand } from "@baret/content";
import type { LogoForm } from "@baret/ui";
import { fill } from "@baret/web-ui/lib/util";
import { Download } from "lucide-react";
import { type JSX, useState } from "react";
import { KIT } from "../shared/assets.js";
import { Segments } from "../site/Segments.js";
import { GROUNDS, type Ground, logoFile } from "./logoFile.js";

const copy = brand.logo;
const FORMS = (Object.keys(copy.forms) as LogoForm[]).map((value) => ({
  value,
  label: copy.forms[value],
}));
const SURFACES = Object.keys(GROUNDS) as Ground[];

/** The logo on the ground it will stand on, and the file for exactly that. */
export function LogoPicker(): JSX.Element {
  const [form, setForm] = useState<LogoForm>("horizontal");
  const [ground, setGround] = useState<Ground>("light");
  const svg = KIT[logoFile(form, ground, "svg")].src;
  const png = KIT[logoFile(form, ground, "png")].src;
  return (
    <div className="logo-picker">
      <div className="logo-stage" data-form={form} style={{ background: GROUNDS[ground].fill }}>
        <img
          src={svg}
          alt={fill(copy.alt, { form: copy.forms[form], ground: copy.grounds[ground] })}
        />
      </div>
      <div className="logo-tools">
        <Segments label={copy.formLabel} items={FORMS} value={form} onChange={setForm} />
        <fieldset className="grounds">
          <legend className="sr-only">{copy.groundLabel}</legend>
          {SURFACES.map((id) => (
            <label key={id}>
              <input
                type="radio"
                name="ground"
                value={id}
                checked={ground === id}
                onChange={() => setGround(id)}
              />
              <span aria-hidden="true" style={{ background: GROUNDS[id].fill }} />
              {copy.grounds[id]}
            </label>
          ))}
        </fieldset>
        <div className="actions">
          <a className="btn btn-primary" href={svg} download>
            <Download aria-hidden="true" className="size-4" />
            {copy.svg}
          </a>
          <a className="btn" href={png} download>
            {copy.png}
          </a>
        </div>
      </div>
    </div>
  );
}
