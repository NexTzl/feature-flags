import { readFileSync } from "node:fs";
import { createFlagServer } from "./server.ts";
import { parseFlags } from "./validate.ts";

const file = process.env.FLAGS_FILE ?? "./flags.json";
const port = Number(process.env.PORT ?? 3002);

let flags;
try {
  flags = parseFlags(JSON.parse(readFileSync(file, "utf8")));
} catch (err) {
  console.error(`Configuracao invalida em ${file}: ${err instanceof Error ? err.message : err}`);
  console.error("Veja examples/flags.example.json.");
  process.exit(1);
}

createFlagServer(flags).listen(port, () => {
  console.log(`feature-flags: ${flags.length} flags em http://localhost:${port}`);
});
