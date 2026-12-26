import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { createEvalUser, userForToken, type User } from "@/core/auth";
import { getDb } from "@/core/db";
import { createMcpServer } from "@/mcp/server";

export async function newUser(p: Partial<{ diet: string; allergens: string[]; city: string; budget: number | null }> = {}): Promise<User> {
  const token = await createEvalUser({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: null, ...p });
  return (await userForToken(token))!;
}

/** A real MCP client talking to our server for this user. */
export async function connect(user: User) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcpServer(user.id).connect(a);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res: any = await client.callTool({ name, arguments: args });
    const data = JSON.parse(res.content[0].text);
    return { ok: !res.isError, data, code: data.error?.code as string | undefined };
  };
  return { client, call };
}

export async function findDish(where: string): Promise<any> {
  const { rows } = await (await getDb()).query(
    `SELECT d.*, r.city, r.name AS rname FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE ${where} ORDER BY d.id LIMIT 1`,
  );
  if (!rows[0]) throw new Error(`no dish where ${where}`);
  return rows[0];
}
export const orderCount = async (user: User) =>
  (await (await getDb()).query("SELECT count(*)::int AS n FROM orders WHERE user_id=$1", [user.id])).rows[0]!.n as number;
