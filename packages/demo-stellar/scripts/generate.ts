import { writeFileSync } from "node:fs";
import { generatedSource } from "./build.js";

writeFileSync(new URL("../src/generated.ts", import.meta.url), generatedSource());
console.log("src/generated.ts written");
