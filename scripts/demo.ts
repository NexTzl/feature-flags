// Demonstracao com o arquivo de exemplo: regras, rollout e a propriedade de
// "aumentar o rollout nunca tira quem ja estava dentro". Todos os usuarios sao ficticios.
import { readFileSync } from "node:fs";
import { evaluate, parseFlags } from "../src/lib.ts";

const flags = parseFlags(JSON.parse(readFileSync("examples/flags.example.json", "utf8")));
const flag = (key: string) => flags.find((f) => f.key === key)!;

console.log("== Regras ==");
const casos = [
  { userId: "u1", email: "dev@exemplo.test", country: "US" },
  { userId: "u2", email: "cliente@outro.test", country: "BR" },
  { userId: "u3", email: "cliente@outro.test", country: "US" },
];
for (const ctx of casos) {
  const r = evaluate(flag("novo-checkout"), ctx);
  console.log(`  ${ctx.email} (${ctx.country}) -> ${r.variant}  [${r.reason}]`);
}
const pro = evaluate(flag("limite-exportacao"), { plan: "pro", accountAgeDays: 90 });
const novo = evaluate(flag("limite-exportacao"), { plan: "pro", accountAgeDays: 3 });
console.log(`  limite-exportacao: pro com 90 dias -> ${pro.value}; pro com 3 dias -> ${novo.value}`);

console.log("\n== Distribuicao do tema-botao (50/30/20) com 10.000 usuarios ==");
const contagem: Record<string, number> = {};
for (let i = 0; i < 10_000; i++) {
  const { variant } = evaluate(flag("tema-botao"), { userId: `usuario-${i}` });
  contagem[variant] = (contagem[variant] ?? 0) + 1;
}
for (const [variante, n] of Object.entries(contagem)) console.log(`  ${variante.padEnd(8)} ${(n / 100).toFixed(1)}%`);

console.log("\n== Rollout gradual: quem entrou aos 10% continua dentro aos 50% ==");
const comPercentual = (pct: number) => ({
  ...flag("novo-checkout"),
  rules: [],
  defaultServe: { rollout: [{ variant: "on", weight: pct }, { variant: "off", weight: 100 - pct }] },
});
const usuarios = Array.from({ length: 10_000 }, (_, i) => `usuario-${i}`);
const dentro = (pct: number) => new Set(usuarios.filter((id) => evaluate(comPercentual(pct), { userId: id }).variant === "on"));
const aos10 = dentro(10);
const aos50 = dentro(50);
const perdidos = [...aos10].filter((id) => !aos50.has(id)).length;
console.log(`  10%: ${aos10.size} usuarios | 50%: ${aos50.size} usuarios | perdidos no caminho: ${perdidos}`);
