import { useEffect, useState, type FormEvent } from "react";

type Notes = {
  id: string;
  session_id: string;
  mentor_id: string;
  agenda: string;
  notes: string;
  updated_at: string;
};

type Props = { token: string; sessionId: string };

async function responseError(response: Response): Promise<string> {
  try {
    const data = await response.json();
    return typeof data.detail === "string" ? data.detail : "The request could not be completed.";
  } catch {
    return "The request could not be completed.";
  }
}

export default function MentorSessionNotes({ token, sessionId }: Props) {
  const [agenda, setAgenda] = useState("");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/sessions/${sessionId}/mentor-notes`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseError(response));
        return (await response.json()) as Notes | null;
      })
      .then((saved) => {
        if (!saved) return;
        setAgenda(saved.agenda);
        setNotes(saved.notes);
      })
      .catch((loadError: unknown) => {
        if (loadError instanceof DOMException && loadError.name === "AbortError") return;
        setError(loadError instanceof Error ? loadError.message : "Could not load mentor notes.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [sessionId, token]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/sessions/${sessionId}/mentor-notes`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ agenda, notes }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const saved = (await response.json()) as Notes;
      setAgenda(saved.agenda);
      setNotes(saved.notes);
      setNotice("Private notes saved.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save mentor notes.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mentor-notes-panel" aria-label="Private mentor notes">
      <h3>Private mentor notes</h3>
      <p className="feedback-muted">Only you can see these notes.</p>
      {loading ? <p className="feedback-muted">Loading notes…</p> : (
        <form className="feedback-form" onSubmit={save}>
          <label htmlFor={`agenda-${sessionId}`}>Agenda</label>
          <textarea
            id={`agenda-${sessionId}`}
            maxLength={2000}
            rows={2}
            value={agenda}
            onChange={(event) => setAgenda(event.target.value)}
            placeholder="Topics to cover"
          />
          <label htmlFor={`notes-${sessionId}`}>Session notes</label>
          <textarea
            id={`notes-${sessionId}`}
            maxLength={10000}
            rows={5}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Progress, follow-up, and next steps"
          />
          <div className="feedback-form-footer">
            <span>{notes.length}/10000</span>
            <button className="quiet-button" disabled={saving || loading} type="submit">
              {saving ? "Saving…" : "Save private notes"}
            </button>
          </div>
          {notice && <p className="feedback-notice" role="status">{notice}</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
        </form>
      )}
      {loading && error && <p className="form-error" role="alert">{error}</p>}
    </section>
  );
}
