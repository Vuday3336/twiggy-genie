"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CopyButton, send } from "./ui";

interface Token { id: string; label: string; created_at: string; expires_at: string }

export function Connect({ endpoint }: { endpoint: string }) {
  const [tokens, setTokens] = useState<Token[]>([]);
  const [label, setLabel] = useState("Claude Desktop");
  const [fresh, setFresh] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(() => send("/api/tokens").then((d) => setTokens(d.tokens), (e) => setError(e.message)), []);
  useEffect(() => void load(), [load]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      setFresh((await send("/api/tokens", "POST", { label })).token);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const revoke = async (id: string) => {
    await send("/api/tokens", "DELETE", { id }).catch((e) => setError(e.message));
    await load();
  };

  const token = fresh || "YOUR_TOKEN";
  const claudeCode = `claude mcp add --transport http twiggy ${endpoint} --header "Authorization: Bearer ${token}"`;
  const cursor = JSON.stringify({ mcpServers: { twiggy: { url: endpoint, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
  const desktop = JSON.stringify(
    { mcpServers: { twiggy: { command: "npx", args: ["-y", "mcp-remote", endpoint, "--header", "Authorization:${TWIGGY_AUTH}"], env: { TWIGGY_AUTH: `Bearer ${token}` } } } },
    null,
    2,
  );

  return (
    <main className="page">
      <div>
        <h1>Order from any assistant</h1>
        <p className="soft" style={{ marginTop: 8, maxWidth: "62ch" }}>Give Claude, Cursor or another MCP app a token and it can order as you. Your diet, allergies and the yes before every order still apply. What it adds shows up on your slip here.</p>
      </div>
      <section>
        <h2>Create a token</h2>
        <form className="row" onSubmit={create}>
          <label className="field" style={{ flex: "1 1 240px" }}>Which app is it for?<input value={label} onChange={(e) => setLabel(e.target.value)} required maxLength={40} /></label>
          <button className="btn" style={{ alignSelf: "end" }}>Create token</button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        {fresh && (
          <div className="sheet form">
            <p><b>Copy it now.</b> We store only a fingerprint, so it cannot be shown again. The examples below already include it.</p>
            <pre className="code">{fresh}</pre>
            <div><CopyButton text={fresh} label="Copy token" /></div>
          </div>
        )}
      </section>
      {([["Claude Code", claudeCode], ["Cursor, in .cursor/mcp.json", cursor], ["Claude Desktop, in claude_desktop_config.json", desktop]] as const).map(([title, code]) => (
        <section key={title}>
          <div className="row" style={{ justifyContent: "space-between" }}><h2>{title}</h2><CopyButton text={code} /></div>
          <pre className="code">{code}</pre>
        </section>
      ))}
      {tokens.length > 0 && (
        <section>
          <h2>Active tokens</h2>
          <ul className="sheet menu">
            {tokens.map((t) => (
              <li key={t.id} style={{ gridTemplateColumns: "1fr auto auto" }}>
                <span>{t.label}</span>
                <span className="soft small">until {new Date(t.expires_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" })}</span>
                <button className="btn plain" onClick={() => revoke(t.id)}>Revoke</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
