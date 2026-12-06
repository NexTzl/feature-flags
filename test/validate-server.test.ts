import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { createFlagServer } from "../src/server.ts";
import { parseFlags } from "../src/validate.ts";

const base = (extra: Record<string, unknown> = {}) => ({
  key: "f",
  variants: [{ key: "on", value: true }, { key: "off", value: false }],
  offVariant: "off",
  ...extra,
});
const parse = (flag: Record<string, unknown>) => parseFlags({ flags: [flag] });

test("o arquivo de exemplo e valido", () => {
  const flags = parseFlags(JSON.parse(readFileSync("examples/flags.example.json", "utf8")));
  assert.deepEqual(flags.map((f) => f.key), ["novo-checkout", "tema-botao", "limite-exportacao"]);
});

test("aplica padroes", () => {
  const [f] = parse(base());
  assert.equal(f?.enabled, true);
  assert.equal(f?.bucketBy, "userId");
  assert.equal(f?.salt, "");
  assert.deepEqual(f?.defaultServe, { variant: "off" });
  assert.deepEqual(f?.rules, []);
});

test("rejeita configuracoes invalidas apontando o campo", () => {
  assert.throws(() => parseFlags({}), /formato/);
  assert.throws(() => parse(base({ key: "Nome Ruim" })), /flags\[0\]\.key/);
  assert.throws(() => parse(base({ variants: [] })), /variants/);
  assert.throws(() => parse(base({ variants: [{ key: "a", value: 1 }, { key: "a", value: 2 }], offVariant: "a" })), /duplicada/);
  assert.throws(() => parse(base({ variants: [{ key: "a", value: {} }], offVariant: "a" })), /value/);
  assert.throws(() => parse(base({ offVariant: "nao-existe" })), /offVariant/);
  assert.throws(() => parse(base({ defaultServe: { variant: "x" } })), /variante desconhecida/);
  assert.throws(() => parse(base({ defaultServe: { rollout: [{ variant: "on", weight: 60 }, { variant: "off", weight: 30 }] } })), /somar 100 \(somam 90\)/);
  assert.throws(() => parse(base({ defaultServe: { rollout: [{ variant: "on", weight: -10 }, { variant: "off", weight: 110 }] } })), /weight/);
  assert.throws(() => parse(base({ rules: [{ id: "r", conditions: [], serve: { variant: "on" } }] })), /ao menos uma condicao/);
  assert.throws(() => parse(base({ rules: [{ id: "r", conditions: [{ attribute: "a", operator: "foo", value: 1 }], serve: { variant: "on" } }] })), /operator/);
  assert.throws(() => parse(base({ rules: [{ id: "r", conditions: [{ attribute: "a", operator: "in", value: "x" }], serve: { variant: "on" } }] })), /exige uma lista/);
  assert.throws(() => parse(base({ rules: [{ id: "r", conditions: [{ attribute: "a", operator: "gt", value: "5" }], serve: { variant: "on" } }] })), /exige um numero/);
  const rule = { id: "r", conditions: [{ attribute: "a", operator: "eq", value: 1 }], serve: { variant: "on" } };
  assert.throws(() => parse(base({ rules: [rule, rule] })), /regra duplicada/);
  assert.throws(() => parseFlags({ flags: [base(), base()] }), /flag duplicada/);
});

// --- servidor ---------------------------------------------------------------

let url = "";
let close: () => void;

before(async () => {
  const flags = parseFlags({
    flags: [
      base({
        key: "novo-checkout",
        rules: [{ id: "interno", conditions: [{ attribute: "email", operator: "endsWith", value: "@exemplo.test" }], serve: { variant: "on" } }],
      }),
      base({ key: "sempre-on", defaultServe: { variant: "on" } }),
    ],
  });
  const server = createFlagServer(flags);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => {
    server.closeAllConnections();
    server.close();
  };
});

after(() => close());

const post = (path: string, body: unknown) =>
  fetch(`${url}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("POST /evaluate devolve valor, variante e motivo", async () => {
  const res = await post("/evaluate", { flag: "novo-checkout", context: { email: "ana@exemplo.test" } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { flag: "novo-checkout", variant: "on", value: true, reason: "rule:interno" });

  const other = await post("/evaluate", { flag: "novo-checkout", context: { email: "x@outro.test" } });
  assert.deepEqual(await other.json(), { flag: "novo-checkout", variant: "off", value: false, reason: "default" });
});

test("POST /evaluate-all avalia todas as flags", async () => {
  const res = await post("/evaluate-all", { context: {} });
  const body = (await res.json()) as Record<string, { variant: string }>;
  assert.deepEqual(Object.keys(body), ["novo-checkout", "sempre-on"]);
  assert.equal(body["sempre-on"]?.variant, "on");
});

test("GET /flags lista nomes e variantes, sem expor as regras", async () => {
  const res = await fetch(`${url}/flags`);
  const text = await res.text();
  assert.deepEqual(JSON.parse(text), [
    { key: "novo-checkout", enabled: true, variants: ["on", "off"] },
    { key: "sempre-on", enabled: true, variants: ["on", "off"] },
  ]);
  assert.ok(!text.includes("exemplo.test"));
});

test("erros: flag desconhecida, entrada invalida e rota inexistente", async () => {
  assert.equal((await post("/evaluate", { flag: "nao-existe" })).status, 404);
  assert.equal((await post("/evaluate", {})).status, 400);
  assert.equal((await post("/evaluate", { flag: "sempre-on", context: [1] })).status, 400);
  const bad = await fetch(`${url}/evaluate`, { method: "POST", body: "isso nao e json" });
  assert.equal(bad.status, 400);
  const big = await fetch(`${url}/evaluate`, { method: "POST", body: "x".repeat(200_000) });
  assert.equal(big.status, 413);
  assert.equal((await fetch(`${url}/nada`)).status, 404);
  assert.equal((await fetch(`${url}/health`)).status, 200);
});
