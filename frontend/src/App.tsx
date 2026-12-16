import { useEffect, useState } from "react";

type ApiStatus = "checking" | "online" | "offline";

export default function App() {
  const [apiStatus, setApiStatus] = useState<ApiStatus>("checking");

  useEffect(() => {
    fetch("/api/health/live")
      .then((response) => {
        if (!response.ok) throw new Error("API request failed");
        return response.json();
      })
      .then(() => setApiStatus("online"))
      .catch(() => setApiStatus("offline"));
  }, []);

  return (
    <main className="page-shell">
      <section className="welcome-card" aria-labelledby="page-title">
        <p className="eyebrow">MENTORING, BUILT TOGETHER</p>
        <h1 id="page-title">Your next great session starts here.</h1>
        <p className="intro">
          A shared space for mentors and students to learn by building.
        </p>
        <div className="status-row" role="status">
          <span className={`status-dot status-${apiStatus}`} />
          API {apiStatus === "checking" ? "checking" : apiStatus}
        </div>
        <p className="day-label">Project foundation · Day 1</p>
      </section>
    </main>
  );
}
