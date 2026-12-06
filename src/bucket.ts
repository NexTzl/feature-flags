import { createHash } from "node:crypto";

/**
 * Balde deterministico em [0, 100) para (flag, salt, id).
 * O mesmo usuario cai sempre no mesmo balde em uma flag, e baldes de flags
 * diferentes sao independentes (evita que o mesmo grupo seja sempre o "cobaia").
 */
export function bucketOf(flagKey: string, salt: string, id: string): number {
  const digest = createHash("sha256").update(JSON.stringify([flagKey, salt, id])).digest();
  return (digest.readUInt32BE(0) / 2 ** 32) * 100;
}
