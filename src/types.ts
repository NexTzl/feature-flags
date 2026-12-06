export type Value = boolean | string | number;

export type Context = Record<string, unknown>;

export interface Variant {
  key: string;
  value: Value;
}

export type Operator =
  | "eq" | "neq" | "in" | "notIn"
  | "contains" | "startsWith" | "endsWith"
  | "gt" | "gte" | "lt" | "lte";

export interface Condition {
  attribute: string;
  operator: Operator;
  value: unknown;
}

/** O que servir: uma variante fixa, ou uma distribuicao percentual (pesos somam 100). */
export type Serve =
  | { variant: string }
  | { rollout: Array<{ variant: string; weight: number }> };

export interface Rule {
  id: string;
  /** Todas as condicoes precisam bater (E). */
  conditions: Condition[];
  serve: Serve;
}

export interface Flag {
  key: string;
  /** Chave geral: quando false, serve sempre `offVariant`. */
  enabled: boolean;
  variants: Variant[];
  offVariant: string;
  /** Regras avaliadas em ordem; vale a primeira que bater. */
  rules: Rule[];
  /** Servido quando nenhuma regra bate. */
  defaultServe: Serve;
  /** Atributo do contexto usado para sortear o balde (padrao: userId). */
  bucketBy: string;
  /** Muda a distribuicao sem alterar a chave da flag. */
  salt: string;
}

export interface Evaluation {
  flag: string;
  variant: string;
  value: Value;
  /** disabled | rule:<id> | default | no-bucket-key (alem do sufixo :rollout quando houve sorteio) */
  reason: string;
}
