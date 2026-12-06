import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { evaluate } from "./evaluate.ts";
import type { Context, Flag } from "./types.ts";

const MAX_BODY_BYTES = 100_000;
/** Acima do limite o corpo e descartado sem guardar; acima deste teto a conexao e cortada. */
const MAX_DISCARD_BYTES = 10 * MAX_BODY_BYTES;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(data));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    // Responder 413 no meio do envio faz o cliente ver a conexao cair (ECONNRESET)
    // em vez do erro. Por isso o excesso e lido e descartado, ate um teto.
    if (size > MAX_DISCARD_BYTES) {
      req.destroy();
      throw new HttpError(413, "corpo grande demais");
    }
    if (size <= MAX_BODY_BYTES) chunks.push(chunk as Buffer);
  }
  if (size > MAX_BODY_BYTES) throw new HttpError(413, "corpo grande demais");
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error();
    return parsed as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "corpo deve ser um objeto JSON");
  }
}

function contextOf(body: Record<string, unknown>): Context {
  const ctx = body.context ?? {};
  if (typeof ctx !== "object" || ctx === null || Array.isArray(ctx)) throw new HttpError(400, "context deve ser um objeto");
  return ctx as Context;
}

export function createFlagServer(flags: Flag[]): Server {
  const byKey = new Map(flags.map((f) => [f.key, f]));

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    const method = req.method ?? "GET";

    if (method === "GET" && path === "/health") return sendJson(res, 200, { ok: true });

    // Lista so nomes e variantes: as regras de segmentacao nao saem daqui.
    if (method === "GET" && path === "/flags") {
      return sendJson(res, 200, flags.map((f) => ({ key: f.key, enabled: f.enabled, variants: f.variants.map((v) => v.key) })));
    }

    if (method === "POST" && path === "/evaluate") {
      const body = await readJson(req);
      if (typeof body.flag !== "string") throw new HttpError(400, "campo obrigatorio: flag");
      const flag = byKey.get(body.flag);
      if (!flag) throw new HttpError(404, "flag desconhecida");
      return sendJson(res, 200, evaluate(flag, contextOf(body)));
    }

    if (method === "POST" && path === "/evaluate-all") {
      const context = contextOf(await readJson(req));
      return sendJson(res, 200, Object.fromEntries(flags.map((f) => [f.key, evaluate(f, context)])));
    }

    throw new HttpError(404, "rota inexistente");
  }

  return createServer((req, res) => {
    route(req, res).catch((err: unknown) => {
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
      console.error(err);
      sendJson(res, 500, { error: "erro interno" });
    });
  });
}
