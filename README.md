# feature-flags

Serviço de feature flags em TypeScript, sem dependências: rollout percentual determinístico, regras de segmentação e uma API HTTP de avaliação.

Todos os nomes, e-mails e usuários dos exemplos, testes e da demonstração são fictícios.

## O que faz

- **Rollout percentual pegajoso.** O usuário cai num balde de 0 a 100 calculado por `sha256(flag, salt, id)`. O mesmo usuário recebe sempre a mesma variante, sem guardar estado.
- **Rollout gradual sem trocar quem já entrou.** Subir de 10% para 50% só acrescenta usuários: quem estava dentro continua dentro (a demonstração confere: 0 perdidos no caminho).
- **Independência entre flags.** O balde depende da chave da flag e do `salt`, então o mesmo grupo de usuários não é sempre a "cobaia" de todos os experimentos. Mudar o `salt` reembaralha uma flag.
- **Regras de segmentação** avaliadas em ordem (vale a primeira que bater), com condições combinadas por E. Operadores: `eq`, `neq`, `in`, `notIn`, `contains`, `startsWith`, `endsWith`, `gt`, `gte`, `lt`, `lte`.
- **Variantes com valor**: boolean, texto ou número, inclusive distribuições multivariantes (por exemplo, 50/30/20).
- **Chave geral** (`enabled: false`) que serve sempre a variante desligada, acima de qualquer regra.
- **Motivo em cada resposta** (`disabled`, `rule:<id>`, `rule:<id>:rollout`, `default`, `default:rollout`, `no-bucket-key`), o que facilita depurar por que alguém recebeu uma variante.
- **Validação rigorosa** do arquivo de configuração, com mensagens que apontam o campo, por exemplo `flags[0].defaultServe.rollout: os pesos devem somar 100 (somam 90)`.

## Decisões de projeto

- **Atributo ausente nunca bate**, nem em `neq` e `notIn`. Sem informação sobre o usuário, ele não é enquadrado em um segmento. Comparações são estritas, sem coerção (`"1"` não é igual a `1`, e texto não compara com `gt`).
- **Sem id para sortear, serve a variante desligada** com o motivo `no-bucket-key`, em vez de sortear às cegas e dar resultados diferentes a cada chamada.
- **`bucketBy`** troca o atributo do sorteio. Com `orgId`, uma organização inteira cai na mesma variante.
- **`GET /flags` não expõe regras**, só nomes e variantes. Ainda assim, é um serviço interno: não o exponha direto a navegadores sem uma camada de proteção.

## Como rodar

Requer Node.js 24 ou mais novo (executa TypeScript diretamente).

```bash
npm install     # só para typecheck
npm test        # 21 testes, incluindo distribuição estatística
npm run demo    # regras, distribuição 50/30/20 e rollout gradual
```

Para servir de verdade, copie `examples/flags.example.json` para `flags.json`, ajuste e rode `npm start`. Variáveis: `FLAGS_FILE` (padrão `./flags.json`) e `PORT` (padrão 3002). Para mudar as flags, edite o arquivo e reinicie.

## API

| Rota | Descrição |
|---|---|
| `POST /evaluate` | `{ "flag": "novo-checkout", "context": { "userId": "u1", "country": "BR" } }` |
| `POST /evaluate-all` | `{ "context": { ... } }` avalia todas as flags de uma vez |
| `GET /flags` | Nomes, estado e variantes |
| `GET /health` | Verificação de saúde |

Resposta de `/evaluate`:

```json
{ "flag": "novo-checkout", "variant": "on", "value": true, "reason": "rule:equipe-interna" }
```

## Configuração

```json
{
  "flags": [{
    "key": "novo-checkout",
    "variants": [{ "key": "on", "value": true }, { "key": "off", "value": false }],
    "offVariant": "off",
    "rules": [
      { "id": "equipe-interna",
        "conditions": [{ "attribute": "email", "operator": "endsWith", "value": "@exemplo.test" }],
        "serve": { "variant": "on" } }
    ],
    "defaultServe": { "rollout": [{ "variant": "on", "weight": 10 }, { "variant": "off", "weight": 90 }] },
    "salt": "v1"
  }]
}
```

Padrões: `enabled: true`, `bucketBy: "userId"`, `salt: ""`, `rules: []` e `defaultServe: { "variant": <offVariant> }`.

Como biblioteca: `import { parseFlags, evaluate } from "./src/lib.ts"`.

## Limites conhecidos

As flags vêm de um arquivo lido na partida, sem recarga a quente, sem interface de edição e sem histórico de auditoria. Não há suporte a expressões regulares nas condições, de propósito, para evitar custo imprevisível na avaliação.

## Licença

MIT
