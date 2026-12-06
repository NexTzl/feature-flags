import assert from "node:assert/strict";
import { test } from "node:test";
import { bucketOf } from "../src/bucket.ts";
import { evaluate, matches } from "../src/evaluate.ts";
import { parseFlags } from "../src/validate.ts";
import type { Flag } from "../src/types.ts";

function flagFrom(overrides: Record<string, unknown> = {}): Flag {
  const [flag] = parseFlags({
    flags: [
      {
        key: "f",
        variants: [{ key: "on", value: true }, { key: "off", value: false }],
        offVariant: "off",
        ...overrides,
      },
    ],
  });
  return flag!;
}

const ids = (n: number) => Array.from({ length: n }, (_, i) => `usuario-${i}`);
const share = (flag: Flag, variant: string, n = 20_000) =>
  ids(n).filter((id) => evaluate(flag, { userId: id }).variant === variant).length / n;

// --- balde ------------------------------------------------------------------

test("balde: deterministico, em [0,100) e independente entre flags e salts", () => {
  assert.equal(bucketOf("f", "", "ana"), bucketOf("f", "", "ana"));
  const all = ids(2000).map((id) => bucketOf("f", "", id));
  assert.ok(all.every((b) => b >= 0 && b < 100));
  assert.notEqual(bucketOf("f", "", "ana"), bucketOf("g", "", "ana"));
  assert.notEqual(bucketOf("f", "", "ana"), bucketOf("f", "v2", "ana"));
});

test("balde: distribuicao uniforme (10 faixas de 10% com 20 mil usuarios)", () => {
  const counts = new Array<number>(10).fill(0);
  for (const id of ids(20_000)) counts[Math.floor(bucketOf("f", "", id) / 10)]!++;
  for (const c of counts) assert.ok(c > 1800 && c < 2200, `faixa fora do esperado: ${c}`);
});

// --- rollout ----------------------------------------------------------------

test("rollout de 10% atinge ~10% dos usuarios", () => {
  const flag = flagFrom({ defaultServe: { rollout: [{ variant: "on", weight: 10 }, { variant: "off", weight: 90 }] } });
  const p = share(flag, "on");
  assert.ok(p > 0.09 && p < 0.11, `esperava ~10%, obteve ${(p * 100).toFixed(2)}%`);
});

test("rollout e pegajoso: o mesmo usuario sempre recebe a mesma variante", () => {
  const flag = flagFrom({ defaultServe: { rollout: [{ variant: "on", weight: 50 }, { variant: "off", weight: 50 }] } });
  for (const id of ids(200)) {
    const first = evaluate(flag, { userId: id }).variant;
    for (let i = 0; i < 3; i++) assert.equal(evaluate(flag, { userId: id }).variant, first);
  }
});

test("aumentar o rollout nunca tira quem ja estava dentro (monotonico)", () => {
  const at = (pct: number) =>
    flagFrom({ defaultServe: { rollout: [{ variant: "on", weight: pct }, { variant: "off", weight: 100 - pct }] } });
  const small = at(10);
  const large = at(30);
  for (const id of ids(5000)) {
    if (evaluate(small, { userId: id }).variant === "on") assert.equal(evaluate(large, { userId: id }).variant, "on");
  }
});

test("rollout multivariante respeita os pesos 50/30/20", () => {
  const [flag] = parseFlags({
    flags: [{
      key: "tema",
      variants: [{ key: "a", value: "A" }, { key: "b", value: "B" }, { key: "c", value: "C" }],
      offVariant: "a",
      defaultServe: { rollout: [{ variant: "a", weight: 50 }, { variant: "b", weight: 30 }, { variant: "c", weight: 20 }] },
    }],
  });
  const f = flag!;
  assert.ok(Math.abs(share(f, "a") - 0.5) < 0.02);
  assert.ok(Math.abs(share(f, "b") - 0.3) < 0.02);
  assert.ok(Math.abs(share(f, "c") - 0.2) < 0.02);
});

test("salt e chave da flag reembaralham quem entra no rollout", () => {
  const roll = { rollout: [{ variant: "on", weight: 50 }, { variant: "off", weight: 50 }] };
  const a = flagFrom({ defaultServe: roll, salt: "v1" });
  const b = flagFrom({ defaultServe: roll, salt: "v2" });
  const differ = ids(1000).filter((id) => evaluate(a, { userId: id }).variant !== evaluate(b, { userId: id }).variant).length;
  assert.ok(differ > 300, `salt deveria mudar ~50% das atribuicoes, mudou ${differ}/1000`);
});

test("sem id para sortear, serve a variante desligada com motivo claro", () => {
  const flag = flagFrom({ defaultServe: { rollout: [{ variant: "on", weight: 100 }] } });
  assert.deepEqual(evaluate(flag, {}), { flag: "f", variant: "off", value: false, reason: "no-bucket-key" });
  assert.equal(evaluate(flag, { userId: "" }).reason, "no-bucket-key");
  assert.equal(evaluate(flag, { userId: 42 }).variant, "on"); // id numerico serve
});

test("bucketBy escolhe outro atributo (ex.: organizacao inteira no mesmo grupo)", () => {
  const flag = flagFrom({ bucketBy: "orgId", defaultServe: { rollout: [{ variant: "on", weight: 50 }, { variant: "off", weight: 50 }] } });
  const a = evaluate(flag, { orgId: "org-1", userId: "u1" }).variant;
  assert.equal(evaluate(flag, { orgId: "org-1", userId: "u2" }).variant, a);
});

// --- regras -----------------------------------------------------------------

test("chave geral desligada vence tudo", () => {
  const flag = flagFrom({ enabled: false, defaultServe: { variant: "on" } });
  assert.equal(evaluate(flag, { userId: "x" }).reason, "disabled");
  assert.equal(evaluate(flag, { userId: "x" }).variant, "off");
});

test("primeira regra que bater vence; condicoes se combinam com E", () => {
  const flag = flagFrom({
    rules: [
      { id: "pro-antigo", conditions: [{ attribute: "plan", operator: "eq", value: "pro" }, { attribute: "age", operator: "gte", value: 30 }], serve: { variant: "on" } },
      { id: "qualquer-pro", conditions: [{ attribute: "plan", operator: "eq", value: "pro" }], serve: { variant: "off" } },
    ],
    defaultServe: { variant: "off" },
  });
  assert.equal(evaluate(flag, { plan: "pro", age: 45 }).reason, "rule:pro-antigo");
  assert.equal(evaluate(flag, { plan: "pro", age: 45 }).variant, "on");
  assert.equal(evaluate(flag, { plan: "pro", age: 5 }).reason, "rule:qualquer-pro");
  assert.equal(evaluate(flag, { plan: "free", age: 99 }).reason, "default");
});

test("regra com rollout marca o motivo e sorteia so entre quem bateu", () => {
  const flag = flagFrom({
    rules: [{ id: "br", conditions: [{ attribute: "country", operator: "eq", value: "BR" }], serve: { rollout: [{ variant: "on", weight: 50 }, { variant: "off", weight: 50 }] } }],
    defaultServe: { variant: "off" },
  });
  const br = evaluate(flag, { country: "BR", userId: "u1" });
  assert.equal(br.reason, "rule:br:rollout");
  assert.equal(evaluate(flag, { country: "US", userId: "u1" }).reason, "default");
});

test("operadores", () => {
  const cond = (operator: string, value: unknown, attribute = "x") => ({ attribute, operator, value }) as never;
  assert.equal(matches(cond("eq", "a"), { x: "a" }), true);
  assert.equal(matches(cond("eq", 1), { x: "1" }), false); // sem coercao
  assert.equal(matches(cond("neq", "a"), { x: "b" }), true);
  assert.equal(matches(cond("in", ["a", "b"]), { x: "b" }), true);
  assert.equal(matches(cond("notIn", ["a", "b"]), { x: "c" }), true);
  assert.equal(matches(cond("contains", "ana"), { x: "mariana" }), true);
  assert.equal(matches(cond("contains", "beta"), { x: ["alfa", "beta"] }), true);
  assert.equal(matches(cond("startsWith", "mar"), { x: "mariana" }), true);
  assert.equal(matches(cond("endsWith", "@exemplo.test"), { x: "a@exemplo.test" }), true);
  assert.equal(matches(cond("gt", 5), { x: 6 }), true);
  assert.equal(matches(cond("gte", 5), { x: 5 }), true);
  assert.equal(matches(cond("lt", 5), { x: 4 }), true);
  assert.equal(matches(cond("lte", 5), { x: 6 }), false);
  assert.equal(matches(cond("gt", 5), { x: "10" }), false); // texto nao compara como numero
});

test("atributo ausente ou nulo nunca bate, nem em neq e notIn", () => {
  const cond = (operator: string, value: unknown) => ({ attribute: "x", operator, value }) as never;
  for (const op of ["eq", "neq", "in", "notIn", "contains", "gt"]) {
    assert.equal(matches(cond(op, op === "in" || op === "notIn" ? ["a"] : "a"), {}), false, op);
    assert.equal(matches(cond(op, op === "in" || op === "notIn" ? ["a"] : "a"), { x: null }), false, op);
  }
});
