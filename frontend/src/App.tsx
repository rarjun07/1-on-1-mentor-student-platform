import { useEffect, useState, type FormEvent } from "react";

import EditorRoom from "./EditorRoom";
import MentorSessionNotes from "./MentorSessionNotes";
import NotificationCenter from "./NotificationCenter";
import SessionFeedback from "./SessionFeedback";

type UserProfile = {
  id: string;
  email: string;
  display_name: string;
  role: "mentor" | "student";
};

type StudentOption = { id: string; display_name: string };
type MentoringSession = {
  id: string;
  mentor_id: string;
  student_id: string;
  status: "scheduled" | "active" | "completed" | "cancelled";
  scheduled_at: string;
  start_time: string | null;
  ended_at: string | null;
  created_at: string;
  mentor_name: string;
  student_name: string;
};
type DashboardSummary = {
  total_sessions: number;
  scheduled_sessions: number;
  active_sessions: number;
  completed_sessions: number;
  cancelled_sessions: number;
  feedback_count: number;
  average_rating: number | null;
};
type FormMode = "login" | "register";

async function responseError(response: Response): Promise<string> {
  try {
    const data = await response.json();
    return typeof data.detail === "string" ? data.detail : "The request could not be completed.";
  } catch {
    return "The request could not be completed.";
  }
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function toLocalDateTime(value: string): string {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export default function App() {
  const [token, setToken] = useState(() => sessionStorage.getItem("access_token") ?? "");
  const [profile, setProfile] = useState<UserProfile | null>(() => {
    const saved = sessionStorage.getItem("user_profile");
    return saved ? (JSON.parse(saved) as UserProfile) : null;
  });
  const [mode, setMode] = useState<FormMode>("login");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserProfile["role"]>("student");
  const [profileName, setProfileName] = useState(profile?.display_name ?? "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [settingsNotice, setSettingsNotice] = useState("");
  const [authNotice, setAuthNotice] = useState("");
  const [students, setStudents] = useState<StudentOption[]>([]);
  const [sessions, setSessions] = useState<MentoringSession[]>([]);
  const [summary, setSummary] = useState<DashboardSummary>({
    total_sessions: 0,
    scheduled_sessions: 0,
    active_sessions: 0,
    completed_sessions: 0,
    cancelled_sessions: 0,
    feedback_count: 0,
    average_rating: null,
  });
  const [studentId, setStudentId] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");
  const [sessionFilter, setSessionFilter] = useState<"all" | MentoringSession["status"]>("all");
  const [reschedulingId, setReschedulingId] = useState("");
  const [rescheduleAt, setRescheduleAt] = useState("");
  const [feedbackSessionId, setFeedbackSessionId] = useState("");
  const [notesSessionId, setNotesSessionId] = useState("");
  const [activeSessionId, setActiveSessionId] = useState("");
  const [busy, setBusy] = useState(false);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token || !profile) return;
    const controller = new AbortController();

    async function loadDashboard() {
      setDashboardLoading(true);
      setError("");
      try {
        const headers = { Authorization: `Bearer ${token}` };
        const requests = [
          fetch("/api/sessions", { headers, signal: controller.signal }),
          fetch("/api/dashboard/summary", { headers, signal: controller.signal }),
        ];
        if (profile?.role === "mentor") {
          requests.push(fetch("/api/users/students", { headers, signal: controller.signal }));
        }
        const responses = await Promise.all(requests);
        for (const response of responses) {
          if (!response.ok) throw new Error(await responseError(response));
        }
        const sessionRows = (await responses[0].json()) as MentoringSession[];
        const summaryRow = (await responses[1].json()) as DashboardSummary;
        const studentRows = responses[2]
          ? ((await responses[2].json()) as StudentOption[])
          : [];
        if (controller.signal.aborted) return;
        setSessions(sessionRows);
        setSummary(summaryRow);
        setStudents(studentRows);
        setStudentId((current) => current || studentRows[0]?.id || "");
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setError(loadError instanceof Error ? loadError.message : "Could not load your sessions.");
        }
      } finally {
        if (!controller.signal.aborted) setDashboardLoading(false);
      }
    }

    void loadDashboard();
    return () => controller.abort();
  }, [token, profile]);

  async function refreshSummary() {
    if (!token) return;
    try {
      const response = await fetch("/api/dashboard/summary", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (response.ok) setSummary((await response.json()) as DashboardSummary);
    } catch {
      // Keep the last successful summary if a background refresh is interrupted.
    }
  }

  async function handleAuthentication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");

    try {
      if (mode === "register") {
        const registration = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, display_name: displayName, password, role }),
        });
        if (!registration.ok) throw new Error(await responseError(registration));
      }

      const credentials = new URLSearchParams({ username: email, password });
      const login = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: credentials,
      });
      if (!login.ok) throw new Error(await responseError(login));
      const auth = (await login.json()) as { access_token: string };
      const userResponse = await fetch("/api/auth/me", {
        headers: { Authorization: `Bearer ${auth.access_token}` },
      });
      if (!userResponse.ok) throw new Error(await responseError(userResponse));

      const user = (await userResponse.json()) as UserProfile;
      sessionStorage.setItem("access_token", auth.access_token);
      sessionStorage.setItem("user_profile", JSON.stringify(user));
      setToken(auth.access_token);
      setProfile(user);
      setProfileName(user.display_name);
      setPassword("");
      setAuthNotice("");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function scheduleSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!studentId || !scheduledAt) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/sessions/create", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ student_id: studentId, scheduled_at: new Date(scheduledAt).toISOString() }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const created = (await response.json()) as MentoringSession;
      const withNames = {
        ...created,
        mentor_name: profile?.display_name ?? "Mentor",
        student_name: students.find((student) => student.id === studentId)?.display_name ?? "Student",
      };
      setSessions((current) => [...current, withNames].sort(
        (left, right) => Date.parse(left.scheduled_at) - Date.parse(right.scheduled_at),
      ));
      setScheduledAt("");
      void refreshSummary();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not schedule this session.");
    } finally {
      setBusy(false);
    }
  }

  async function openSession(sessionId: string) {
    if (!profile) return;
    setBusy(true);
    setError("");
    const isStudent = profile.role === "student";
    try {
      const response = await fetch(
        isStudent ? "/api/sessions/join" : `/api/sessions/${sessionId}`,
        {
          method: isStudent ? "POST" : "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            ...(isStudent ? { "Content-Type": "application/json" } : {}),
          },
          ...(isStudent ? { body: JSON.stringify({ session_id: sessionId }) } : {}),
        },
      );
      if (!response.ok) throw new Error(await responseError(response));
      const session = (await response.json()) as MentoringSession;
      setSessions((current) => current.map((item) => item.id === session.id ? { ...item, ...session } : item));
      void refreshSummary();
      setActiveSessionId(session.id);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not open this session.");
    } finally {
      setBusy(false);
    }
  }

  async function rescheduleSession(event: FormEvent<HTMLFormElement>, sessionId: string) {
    event.preventDefault();
    if (!rescheduleAt) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/sessions/${sessionId}/schedule`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ scheduled_at: new Date(rescheduleAt).toISOString() }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const updated = (await response.json()) as Partial<MentoringSession>;
      setSessions((current) => current.map((session) => session.id === sessionId
        ? { ...session, ...updated }
        : session));
      void refreshSummary();
      setReschedulingId("");
      setRescheduleAt("");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not reschedule this session.");
    } finally {
      setBusy(false);
    }
  }

  async function cancelSession(sessionId: string) {
    if (!window.confirm("Cancel this scheduled session?")) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/sessions/${sessionId}/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error(await responseError(response));
      const updated = (await response.json()) as Partial<MentoringSession>;
      setSessions((current) => current.map((session) => session.id === sessionId
        ? { ...session, ...updated }
        : session));
      void refreshSummary();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not cancel this session.");
    } finally {
      setBusy(false);
    }
  }

  async function updateProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setSettingsError("");
    setSettingsNotice("");
    try {
      const response = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ display_name: profileName }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const updated = (await response.json()) as UserProfile;
      sessionStorage.setItem("user_profile", JSON.stringify(updated));
      setProfile(updated);
      setProfileName(updated.display_name);
      setSettingsNotice("Profile name updated.");
    } catch (requestError) {
      setSettingsError(requestError instanceof Error ? requestError.message : "Could not update your profile.");
    } finally {
      setBusy(false);
    }
  }

  async function updatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      setSettingsError("The new passwords do not match.");
      return;
    }
    setBusy(true);
    setSettingsError("");
    setSettingsNotice("");
    try {
      const response = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      sessionStorage.removeItem("access_token");
      sessionStorage.removeItem("user_profile");
      setEmail(profile?.email ?? "");
      setToken("");
      setProfile(null);
      setActiveSessionId("");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setMode("login");
      setAuthNotice("Password changed. Please sign in again with your new password.");
    } catch (requestError) {
      setSettingsError(requestError instanceof Error ? requestError.message : "Could not change your password.");
    } finally {
      setBusy(false);
    }
  }

  function signOut() {
    sessionStorage.removeItem("access_token");
    sessionStorage.removeItem("user_profile");
    setToken("");
    setProfile(null);
    setActiveSessionId("");
    setSessions([]);
    setStudents([]);
    setError("");
    setSettingsError("");
    setSettingsNotice("");
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
  }

  if (activeSessionId) {
    return (
      <EditorRoom
        token={token}
        sessionId={activeSessionId}
        userId={profile?.id ?? ""}
        userName={profile?.display_name ?? "You"}
        onLeave={() => setActiveSessionId("")}
        onSessionEnded={() => {
          setSessions((current) => current.map((session) => session.id === activeSessionId
            ? { ...session, status: "completed", ended_at: new Date().toISOString() }
            : session));
          setActiveSessionId("");
          void refreshSummary();
        }}
      />
    );
  }

  if (token && profile) {
    const orderedSessions = [...sessions].sort(
      (left, right) => Date.parse(left.scheduled_at) - Date.parse(right.scheduled_at),
    );
    const visibleSessions = sessionFilter === "all"
      ? orderedSessions
      : orderedSessions.filter((session) => session.status === sessionFilter);
    return (
      <main className="page-shell dashboard-shell">
        <section className="welcome-card session-card">
          <p className="eyebrow">YOUR MENTORING SPACE</p>
          <div className="signed-in-row">
            <div>
              <h1 className="session-title">Welcome, {profile.display_name}</h1>
              <p className="intro compact-intro">Your {profile.role} sessions and shared workspace.</p>
            </div>
            <div className="dashboard-actions">
              <NotificationCenter token={token} />
              <button className="quiet-button" onClick={signOut} type="button">Sign out</button>
            </div>
          </div>

          <section className="summary-grid" aria-label="Session summary">
            <div className="summary-card"><span>Total sessions</span><strong>{summary.total_sessions}</strong></div>
            <div className="summary-card"><span>Scheduled</span><strong>{summary.scheduled_sessions}</strong></div>
            <div className="summary-card"><span>Active</span><strong>{summary.active_sessions}</strong></div>
            <div className="summary-card"><span>Completed</span><strong>{summary.completed_sessions}</strong></div>
            <div className="summary-card"><span>Cancelled</span><strong>{summary.cancelled_sessions}</strong></div>
            <div className="summary-card">
              <span>{profile.role === "mentor" ? "Learner rating" : "Your rating"}</span>
              <strong>{summary.average_rating === null ? "—" : `${summary.average_rating.toFixed(1)} / 5`}</strong>
              <small>{summary.feedback_count} ratings</small>
            </div>
          </section>

          {profile.role === "mentor" && (
            <form className="schedule-form" onSubmit={scheduleSession}>
              <div>
                <h2>Schedule a session</h2>
                <p>Choose a student and a time. They’ll see it on their dashboard.</p>
              </div>
              <label htmlFor="student-choice">Student</label>
              <select
                id="student-choice"
                required
                value={studentId}
                onChange={(event) => setStudentId(event.target.value)}
                disabled={students.length === 0}
              >
                {students.length === 0
                  ? <option value="">No active students yet</option>
                  : students.map((student) => <option key={student.id} value={student.id}>{student.display_name}</option>)}
              </select>
              <label htmlFor="scheduled-at">Date and time</label>
              <input
                id="scheduled-at"
                type="datetime-local"
                required
                value={scheduledAt}
                onChange={(event) => setScheduledAt(event.target.value)}
              />
              <button className="primary-button" disabled={busy || !studentId} type="submit">
                {busy ? "Saving…" : "Create session"}
              </button>
            </form>
          )}

          <section className="dashboard-sessions" aria-labelledby="sessions-heading">
            <div className="dashboard-section-heading">
              <div>
                <h2 id="sessions-heading">Your sessions</h2>
                <p>{profile.role === "student" ? "Join a scheduled session when you’re ready." : "Open a session to enter its shared workspace."}</p>
              </div>
              <div className="session-heading-tools">
                <label className="visually-hidden" htmlFor="session-filter">Filter sessions</label>
                <select
                  id="session-filter"
                  className="session-filter"
                  value={sessionFilter}
                  onChange={(event) => setSessionFilter(event.target.value as typeof sessionFilter)}
                >
                  <option value="all">All statuses</option>
                  <option value="scheduled">Scheduled</option>
                  <option value="active">Active</option>
                  <option value="completed">Completed</option>
                  <option value="cancelled">Cancelled</option>
                </select>
                <span className="session-count">{visibleSessions.length}</span>
              </div>
            </div>
            {error && <p className="form-error" role="alert">{error}</p>}
            {dashboardLoading ? <p className="empty-state">Loading your sessions…</p> : sessions.length === 0 ? (
              <p className="empty-state">{profile.role === "mentor" ? "No sessions yet. Schedule your first one above." : "No sessions have been scheduled for you yet."}</p>
            ) : visibleSessions.length === 0 ? (
              <p className="empty-state">No {sessionFilter} sessions to show.</p>
            ) : (
              <div className="session-list">
                {visibleSessions.map((session) => (
                  <article className="session-item" key={session.id}>
                    <div className="session-item-copy">
                      <span className={`status-pill status-${session.status}`}>{session.status}</span>
                      <strong>{formatDate(session.scheduled_at)}</strong>
                      <span>with {profile.role === "mentor" ? session.student_name : session.mentor_name}</span>
                      <span className="session-id">Session {session.id.slice(0, 8)}</span>
                    </div>
                    <div className="session-actions">
                      <button
                        className="quiet-button session-open-button"
                        onClick={() => void openSession(session.id)}
                        disabled={busy || session.status === "completed" || session.status === "cancelled"}
                        type="button"
                      >
                        {session.status === "completed" ? "Ended" : session.status === "cancelled" ? "Cancelled" : profile.role === "student" ? "Join session" : "Open room"}
                      </button>
                      {session.status === "scheduled" && profile.role === "mentor" && (
                        <button
                          className="text-button"
                          disabled={busy}
                          onClick={() => {
                            setReschedulingId(reschedulingId === session.id ? "" : session.id);
                            setRescheduleAt(toLocalDateTime(session.scheduled_at));
                          }}
                          type="button"
                        >Reschedule</button>
                      )}
                      {session.status === "scheduled" && (
                        <button className="text-button text-danger" disabled={busy} onClick={() => void cancelSession(session.id)} type="button">Cancel</button>
                      )}
                    </div>
                    {reschedulingId === session.id && session.status === "scheduled" && (
                      <form className="reschedule-form" onSubmit={(event) => void rescheduleSession(event, session.id)}>
                        <label className="visually-hidden" htmlFor={`reschedule-${session.id}`}>New session time</label>
                        <input
                          id={`reschedule-${session.id}`}
                          type="datetime-local"
                          required
                          value={rescheduleAt}
                          onChange={(event) => setRescheduleAt(event.target.value)}
                        />
                        <button className="quiet-button" disabled={busy} type="submit">Save time</button>
                        <button className="text-button" onClick={() => setReschedulingId("")} type="button">Close</button>
                      </form>
                    )}
                    {session.status === "completed" && (
                      <>
                        <button
                          className="text-button feedback-toggle"
                          onClick={() => setFeedbackSessionId(feedbackSessionId === session.id ? "" : session.id)}
                          type="button"
                        >{feedbackSessionId === session.id ? "Hide feedback" : "Session feedback"}</button>
                        {feedbackSessionId === session.id && (
                          <SessionFeedback token={token} sessionId={session.id} role={profile.role} />
                        )}
                      </>
                    )}
                    {profile.role === "mentor" && (
                      <>
                        <button
                          className="text-button feedback-toggle"
                          onClick={() => setNotesSessionId(notesSessionId === session.id ? "" : session.id)}
                          type="button"
                        >{notesSessionId === session.id ? "Hide mentor notes" : "Private mentor notes"}</button>
                        {notesSessionId === session.id && (
                          <MentorSessionNotes token={token} sessionId={session.id} />
                        )}
                      </>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
          <details className="account-settings">
            <summary>Account settings</summary>
            <div className="account-settings-grid">
              <form className="settings-form" onSubmit={updateProfile}>
                <h2>Profile</h2>
                <label htmlFor="profile-name">Display name</label>
                <input
                  id="profile-name"
                  autoComplete="name"
                  maxLength={80}
                  required
                  value={profileName}
                  onChange={(event) => setProfileName(event.target.value)}
                />
                <button className="quiet-button" disabled={busy} type="submit">Save name</button>
              </form>
              <form className="settings-form" onSubmit={updatePassword}>
                <h2>Change password</h2>
                <label htmlFor="current-password">Current password</label>
                <input id="current-password" autoComplete="current-password" required type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} />
                <label htmlFor="new-password">New password</label>
                <input id="new-password" autoComplete="new-password" minLength={8} maxLength={128} required type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} />
                <label htmlFor="confirm-password">Confirm new password</label>
                <input id="confirm-password" autoComplete="new-password" minLength={8} maxLength={128} required type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
                <button className="quiet-button" disabled={busy} type="submit">Change password</button>
              </form>
              {settingsError && <p className="form-error" role="alert">{settingsError}</p>}
              {settingsNotice && <p className="feedback-notice" role="status">{settingsNotice}</p>}
            </div>
          </details>
        </section>
      </main>
    );
  }

  return (
    <main className="page-shell">
      <section className="welcome-card auth-card">
        <p className="eyebrow">MENTORING, BUILT TOGETHER</p>
        <h1 className="auth-title">Your next great session starts here.</h1>
        <p className="intro compact-intro">
          Sign in to open a shared coding session, or create your mentor or student account.
        </p>
        {authNotice && <p className="feedback-notice" role="status">{authNotice}</p>}
        <div className="mode-switch" role="tablist" aria-label="Account access">
          <button
            className={mode === "login" ? "mode-active" : ""}
            onClick={() => { setMode("login"); setError(""); }}
            role="tab"
            aria-selected={mode === "login"}
            type="button"
          >Sign in</button>
          <button
            className={mode === "register" ? "mode-active" : ""}
            onClick={() => { setMode("register"); setError(""); }}
            role="tab"
            aria-selected={mode === "register"}
            type="button"
          >Create account</button>
        </div>
        <form className="stacked-form" onSubmit={handleAuthentication}>
          {mode === "register" && (
            <>
              <label htmlFor="display-name">Your name</label>
              <input id="display-name" autoComplete="name" maxLength={80} required value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
              <label htmlFor="role">I am a</label>
              <select id="role" value={role} onChange={(event) => setRole(event.target.value as UserProfile["role"])}>
                <option value="student">Student</option>
                <option value="mentor">Mentor</option>
              </select>
            </>
          )}
          <label htmlFor="email">Email</label>
          <input id="email" autoComplete="email" maxLength={320} required type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
          <label htmlFor="password">Password</label>
          <input id="password" autoComplete={mode === "register" ? "new-password" : "current-password"} minLength={8} required type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button" disabled={busy} type="submit">
            {busy ? "Please wait…" : mode === "register" ? "Create account" : "Sign in"}
          </button>
        </form>
        <p className="day-label">FastAPI · PostgreSQL · React</p>
      </section>
    </main>
  );
}
