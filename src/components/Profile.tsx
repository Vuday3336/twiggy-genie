"use client";
import { useState, type FormEvent } from "react";
import { ProfileFields, profileBody, send, type ProfileForm } from "./ui";

export function Profile({ initial, areas }: { initial: ProfileForm; areas: Record<string, string[]> }) {
  const [profile, setProfile] = useState(initial);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await send("/api/me", "PUT", profileBody(profile));
      setNote({ ok: true, text: "Saved. Your cart and any open preview are held to these rules from now on." });
    } catch (err) {
      setNote({ ok: false, text: (err as Error).message });
    }
  };
  return (
    <main className="page" style={{ maxWidth: 620 }}>
      <div>
        <h1>Your profile</h1>
        <p className="soft" style={{ marginTop: 8 }}>These rules hold in this chat and in every assistant you connect.</p>
      </div>
      <form className="form" onSubmit={save}>
        <ProfileFields value={profile} areas={areas} onChange={(p) => { setProfile(p); setNote(null); }} />
        {note && <p className={note.ok ? "" : "error"} role="status">{note.text}</p>}
        <div><button className="btn">Save profile</button></div>
      </form>
    </main>
  );
}
