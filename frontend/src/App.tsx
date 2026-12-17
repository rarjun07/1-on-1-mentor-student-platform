import { useState, type FormEvent } from "react";

import EditorRoom from "./EditorRoom";

type UserProfile = {
  id: string;
  email: string;
  display_name: string;
  role: "mentor" | "student";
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
  const [sessionId, setSessionId] = useState("");
  const [activeSessionId, setActiveSessionId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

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
      setPassword("");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function openSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile) return;
    setBusy(true);
    setError("");

    const normalizedId = sessionId.trim();
    const isStudent = profile.role === "student";
    try {
      const response = await fetch(
        isStudent ? "/api/sessions/join" : `/api/sessions/${normalizedId}`,
        {
          method: isStudent ? "POST" : "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            ...(isStudent ? { "Content-Type": "application/json" } : {}),
          },
          ...(isStudent ? { body: JSON.stringify({ session_id: normalizedId }) } : {}),
        },
      );
      if (!response.ok) throw new Error(await responseError(response));
      const session = (await response.json()) as { id: string };
      setActiveSessionId(session.id);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not open this session.");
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
    setSessionId("");
    setError("");
  }

  if (activeSessionId) {
    return (
      <EditorRoom
        token={token}
        sessionId={activeSessionId}
        userId={profile?.id ?? ""}
        userName={profile?.display_name ?? "You"}
        onLeave={() => setActiveSessionId("")}
      />
    );
  }

  if (token && profile) {
    return (
      <main className="page-shell">
        <section className="welcome-card session-card">
          <p className="eyebrow">DAY 5 · SHARED CODE EDITOR</p>
          <div className="signed-in-row">
            <div>
              <h1 className="session-title">Ready to build together?</h1>
              <p className="intro compact-intro">
                Signed in as {profile.display_name} · {profile.role}
              </p>
            </div>
            <button className="quiet-button" onClick={signOut} type="button">
              Sign out
            </button>
          </div>
          <form className="stacked-form" onSubmit={openSession}>
            <label htmlFor="session-id">Session ID</label>
            <input
              id="session-id"
              autoComplete="off"
              placeholder="Paste your session ID"
              required
              value={sessionId}
              onChange={(event) => setSessionId(event.target.value)}
            />
            <p className="field-hint">
              {profile.role === "student"
                ? "Joining starts your scheduled session."
                : "Open a session assigned to you as the mentor."}
            </p>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="primary-button" disabled={busy} type="submit">
              {busy ? "Opening session…" : "Open shared editor"}
            </button>
          </form>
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
        <div className="mode-switch" role="tablist" aria-label="Account access">
          <button
            className={mode === "login" ? "mode-active" : ""}
            onClick={() => { setMode("login"); setError(""); }}
            role="tab"
            aria-selected={mode === "login"}
            type="button"
          >
            Sign in
          </button>
          <button
            className={mode === "register" ? "mode-active" : ""}
            onClick={() => { setMode("register"); setError(""); }}
            role="tab"
            aria-selected={mode === "register"}
            type="button"
          >
            Create account
          </button>
        </div>
        <form className="stacked-form" onSubmit={handleAuthentication}>
          {mode === "register" && (
            <>
              <label htmlFor="display-name">Your name</label>
              <input
                id="display-name"
                autoComplete="name"
                maxLength={80}
                required
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
              />
              <label htmlFor="role">I am a</label>
              <select id="role" value={role} onChange={(event) => setRole(event.target.value as UserProfile["role"])}>
                <option value="student">Student</option>
                <option value="mentor">Mentor</option>
              </select>
            </>
          )}
          <label htmlFor="email">Email</label>
          <input
            id="email"
            autoComplete="email"
            maxLength={320}
            required
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <label htmlFor="password">Password</label>
          <input
            id="password"
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            minLength={8}
            required
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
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
