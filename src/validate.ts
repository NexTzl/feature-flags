import type { Condition, Flag, Operator, Rule, Serve, Value, Variant } from "./types.ts";

const OPERATORS: readonly Operator[] = [
  "eq", "neq", "in", "notIn", "contains", "startsWith", "endsWith", "gt", "gte", "lt", "lte",
];
const NUMERIC: readonly Operator[] = ["gt", "gte", "lt", "lte"];
const STRING_ONLY: readonly Operator[] = ["startsWith", "endsWith"];
const KEY = /^[a-z0-9][a-z0-9._-]*$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function fail(path: string, message: string): never {
  throw new Error(`${path}: ${message}`);
}

function parseVariants(raw: unknown, path: string): Variant[] {
  if (!Array.isArray(raw) || raw.length === 0) fail(path, "deve ser uma lista com ao menos uma variante");
  const seen = new Set<string>();
  return raw.map((item: unknown, i: number): Variant => {
    const p = `${path}[${i}]`;
    if (!isRecord(item)) fail(p, "deve ser um objeto");
    const { key, value } = item;
    if (typeof key !== "string" || !KEY.test(key)) fail(`${p}.key`, "deve ser texto com a-z, 0-9, ponto, hifen ou underscore");
    if (seen.has(key)) fail(`${p}.key`, `variante duplicada "${key}"`);
    seen.add(key);
    if (typeof value !== "boolean" && typeof value !== "string" && !(typeof value === "number" && Number.isFinite(value))) {
      fail(`${p}.value`, "deve ser boolean, texto ou numero");
    }
    return { key, value: value as Value };
  });
}

function parseServe(raw: unknown, path: string, variants: Set<string>): Serve {
  if (!isRecord(raw)) fail(path, "deve ser { variant } ou { rollout }");
  if (raw.variant !== undefined) {
    if (typeof raw.variant !== "string" || !variants.has(raw.variant)) fail(`${path}.variant`, `variante desconhecida "${String(raw.variant)}"`);
    return { variant: raw.variant };
  }
  if (!Array.isArray(raw.rollout) || raw.rollout.length === 0) fail(path, "informe variant ou uma lista rollout");

  let total = 0;
  const rollout = raw.rollout.map((slice: unknown, i: number) => {
    const p = `${path}.rollout[${i}]`;
    if (!isRecord(slice)) fail(p, "deve ser { variant, weight }");
    if (typeof slice.variant !== "string" || !variants.has(slice.variant)) fail(`${p}.variant`, `variante desconhecida "${String(slice.variant)}"`);
    const weight = slice.weight;
    if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0 || weight > 100) fail(`${p}.weight`, "deve ser um numero entre 0 e 100");
    total += weight;
    return { variant: slice.variant, weight };
  });
  if (Math.abs(total - 100) > 1e-9) fail(`${path}.rollout`, `os pesos devem somar 100 (somam ${total})`);
  return { rollout };
}

function parseCondition(raw: unknown, path: string): Condition {
  if (!isRecord(raw)) fail(path, "deve ser um objeto");
  const { attribute, operator, value } = raw;
  if (typeof attribute !== "string" || !attribute) fail(`${path}.attribute`, "e obrigatorio");
  if (typeof operator !== "string" || !OPERATORS.includes(operator as Operator)) fail(`${path}.operator`, `deve ser um de: ${OPERATORS.join(", ")}`);
  const op = operator as Operator;
  if ((op === "in" || op === "notIn") && !Array.isArray(value)) fail(`${path}.value`, `${op} exige uma lista`);
  if (NUMERIC.includes(op) && !(typeof value === "number" && Number.isFinite(value))) fail(`${path}.value`, `${op} exige um numero`);
  if (STRING_ONLY.includes(op) && typeof value !== "string") fail(`${path}.value`, `${op} exige texto`);
  if (value === undefined) fail(`${path}.value`, "e obrigatorio");
  return { attribute, operator: op, value };
}

function parseFlag(raw: unknown, path: string): Flag {
  if (!isRecord(raw)) fail(path, "deve ser um objeto");
  if (typeof raw.key !== "string" || !KEY.test(raw.key)) fail(`${path}.key`, "deve ser texto com a-z, 0-9, ponto, hifen ou underscore");
  if (raw.enabled !== undefined && typeof raw.enabled !== "boolean") fail(`${path}.enabled`, "deve ser true ou false");

  const variants = parseVariants(raw.variants, `${path}.variants`);
  const keys = new Set(variants.map((v) => v.key));
  if (typeof raw.offVariant !== "string" || !keys.has(raw.offVariant)) fail(`${path}.offVariant`, "deve ser uma das variantes declaradas");

  const rulesRaw = raw.rules ?? [];
  if (!Array.isArray(rulesRaw)) fail(`${path}.rules`, "deve ser uma lista");
  const ruleIds = new Set<string>();
  const rules = rulesRaw.map((r: unknown, i: number): Rule => {
    const p = `${path}.rules[${i}]`;
    if (!isRecord(r)) fail(p, "deve ser um objeto");
    if (typeof r.id !== "string" || !KEY.test(r.id)) fail(`${p}.id`, "deve ser texto com a-z, 0-9, ponto, hifen ou underscore");
    if (ruleIds.has(r.id)) fail(`${p}.id`, `regra duplicada "${r.id}"`);
    ruleIds.add(r.id);
    if (!Array.isArray(r.conditions) || r.conditions.length === 0) fail(`${p}.conditions`, "deve ter ao menos uma condicao");
    return {
      id: r.id,
      conditions: r.conditions.map((c: unknown, j: number) => parseCondition(c, `${p}.conditions[${j}]`)),
      serve: parseServe(r.serve, `${p}.serve`, keys),
    };
  });

  const bucketBy = raw.bucketBy ?? "userId";
  if (typeof bucketBy !== "string" || !bucketBy) fail(`${path}.bucketBy`, "deve ser texto");
  const salt = raw.salt ?? "";
  if (typeof salt !== "string") fail(`${path}.salt`, "deve ser texto");

  return {
    key: raw.key,
    enabled: raw.enabled ?? true,
    variants,
    offVariant: raw.offVariant,
    rules,
    defaultServe: parseServe(raw.defaultServe ?? { variant: raw.offVariant }, `${path}.defaultServe`, keys),
    bucketBy,
    salt,
  };
}

/** Valida e normaliza o arquivo de flags. Lanca Error apontando o caminho do campo invalido. */
export function parseFlags(input: unknown): Flag[] {
  if (!isRecord(input) || !Array.isArray(input.flags)) throw new Error('o arquivo deve ter o formato { "flags": [ ... ] }');
  const seen = new Set<string>();
  return input.flags.map((raw: unknown, i: number) => {
    const flag = parseFlag(raw, `flags[${i}]`);
    if (seen.has(flag.key)) fail(`flags[${i}].key`, `flag duplicada "${flag.key}"`);
    seen.add(flag.key);
    return flag;
  });
}
