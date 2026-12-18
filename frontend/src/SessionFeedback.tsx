import { useEffect, useState, type FormEvent } from "react";

type Feedback = {
  id: string;
  session_id: string;
  student_id: string;
  rating: number;
  comment: string;
  created_at: string;
  updated_at: string;
};

type Props = { token: string; sessionId: string; role: "mentor" | "student" };

async function responseError(response: Response): Promise<string> {
  try {
    const data = await response.json();
    return typeof data.detail === "string" ? data.detail : "The request could not be completed.";
  } catch {
    return "The request could not be completed.";
  }
}

export default function SessionFeedback({ token, sessionId, role }: Props) {
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [rating, setRating] = useState("5");
  const [comment, setComment] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/sessions/${sessionId}/feedback`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseError(response));
        return (await response.json()) as Feedback | null;
      })
      .then((savedFeedback) => {
        if (!savedFeedback) return;
        setFeedback(savedFeedback);
        setRating(String(savedFeedback.rating));
        setComment(savedFeedback.comment);
      })
      .catch((loadError: unknown) => {
        if (loadError instanceof DOMException && loadError.name === "AbortError") return;
        setError(loadError instanceof Error ? loadError.message : "Could not load session feedback.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [sessionId, token]);

  async function saveFeedback(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/sessions/${sessionId}/feedback`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ rating: Number(rating), comment }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setFeedback((await response.json()) as Feedback);
      setNotice("Feedback saved.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save feedback.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="session-feedback" aria-label="Session feedback">
      <h3>Session feedback</h3>
      {loading ? <p className="feedback-muted">Loading feedback…</p> : role === "student" ? (
        <form className="feedback-form" onSubmit={saveFeedback}>
          <label htmlFor={`feedback-rating-${sessionId}`}>How was this session?</label>
          <select
            id={`feedback-rating-${sessionId}`}
            value={rating}
            onChange={(event) => setRating(event.target.value)}
          >
            <option value="5">5 · Excellent</option>
            <option value="4">4 · Good</option>
            <option value="3">3 · Okay</option>
            <option value="2">2 · Needs improvement</option>
            <option value="1">1 · Poor</option>
          </select>
          <label htmlFor={`feedback-comment-${sessionId}`}>What did you learn? <span>(optional)</span></label>
          <textarea
            id={`feedback-comment-${sessionId}`}
            maxLength={1000}
            rows={3}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            placeholder="Share a short note about the session"
          />
          <div className="feedback-form-footer">
            <span>{comment.length}/1000</span>
            <button className="quiet-button" disabled={saving || loading} type="submit">
              {saving ? "Saving…" : feedback ? "Update feedback" : "Save feedback"}
            </button>
          </div>
          {notice && <p className="feedback-notice" role="status">{notice}</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
        </form>
      ) : error ? (
        <p className="form-error" role="alert">{error}</p>
      ) : feedback ? (
        <div className="feedback-readonly">
          <strong>{feedback.rating} / 5</strong>
          <p>{feedback.comment || "No written comment was added."}</p>
        </div>
      ) : (
        <p className="feedback-muted">The student hasn’t left feedback yet.</p>
      )}
    </section>
  );
}
