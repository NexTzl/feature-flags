import { bucketOf } from "./bucket.ts";
import type { Condition, Context, Evaluation, Flag, Serve } from "./types.ts";

function isNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/**
 * Uma condicao so bate se o atributo existir no contexto e tiver o tipo esperado.
 * Atributo ausente nunca bate, nem em `neq` e `notIn` (escolha conservadora:
 * sem informacao sobre o usuario, nao o enquadramos em um segmento).
 * Comparacoes sao estritas, sem coercao de tipos.
 */
export function matches(condition: Condition, context: Context): boolean {
  const actual = context[condition.attribute];
  if (actual === undefined || actual === null) return false;
  const expected = condition.value;

  switch (condition.operator) {
    case "eq":
      return actual === expected;
    case "neq":
      return actual !== expected;
    case "in":
      return Array.isArray(expected) && expected.includes(actual);
    case "notIn":
      return Array.isArray(expected) && !expected.includes(actual);
    case "contains":
      if (typeof actual === "string") return typeof expected === "string" && actual.includes(expected);
      return Array.isArray(actual) && actual.includes(expected);
    case "startsWith":
      return typeof actual === "string" && typeof expected === "string" && actual.startsWith(expected);
    case "endsWith":
      return typeof actual === "string" && typeof expected === "string" && actual.endsWith(expected);
    case "gt":
      return isNumber(actual) && isNumber(expected) && actual > expected;
    case "gte":
      return isNumber(actual) && isNumber(expected) && actual >= expected;
    case "lt":
      return isNumber(actual) && isNumber(expected) && actual < expected;
    case "lte":
      return isNumber(actual) && isNumber(expected) && actual <= expected;
  }
}

function resolve(flag: Flag, serve: Serve, context: Context): { variant: string; sampled: boolean } | null {
  if ("variant" in serve) return { variant: serve.variant, sampled: false };

  const raw = context[flag.bucketBy];
  if ((typeof raw !== "string" && !isNumber(raw)) || raw === "") return null; // sem id estavel nao ha sorteio
  const bucket = bucketOf(flag.key, flag.salt, String(raw));

  // Faixas cumulativas na ordem declarada: [0, w1), [w1, w1+w2), ...
  let upper = 0;
  for (const slice of serve.rollout) {
    upper += slice.weight;
    if (bucket < upper) return { variant: slice.variant, sampled: true };
  }
  // So chega aqui por arredondamento de ponto flutuante nos pesos.
  return { variant: serve.rollout[serve.rollout.length - 1]!.variant, sampled: true };
}

export function evaluate(flag: Flag, context: Context = {}): Evaluation {
  const result = (variantKey: string, reason: string): Evaluation => {
    const variant = flag.variants.find((v) => v.key === variantKey)!;
    return { flag: flag.key, variant: variant.key, value: variant.value, reason };
  };

  if (!flag.enabled) return result(flag.offVariant, "disabled");

  const attempt = (serve: Serve, reason: string): Evaluation => {
    const picked = resolve(flag, serve, context);
    if (!picked) return result(flag.offVariant, "no-bucket-key");
    return result(picked.variant, picked.sampled ? `${reason}:rollout` : reason);
  };

  for (const rule of flag.rules) {
    if (rule.conditions.every((c) => matches(c, context))) return attempt(rule.serve, `rule:${rule.id}`);
  }
  return attempt(flag.defaultServe, "default");
}
