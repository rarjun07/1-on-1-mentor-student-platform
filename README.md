# 1-on-1 Mentor–Student Platform

A learning project for live mentoring sessions with collaborative coding, chat, and video.

## Day 1 foundation

- Frontend: React, TypeScript, and Vite
- Backend: Python, FastAPI, and SQLAlchemy
- Database: PostgreSQL
- Local database: Docker Compose

### Start PostgreSQL

```bash
docker compose up -d db
```

The local development database is configured by `compose.yaml`. Copy `.env.example` to `backend/.env` before starting the backend. The example JWT secret is for local development only; replace it with a random secret before deployment.

### Start the backend

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```

The API is available at `http://localhost:8000`. Interactive API documentation is at `http://localhost:8000/docs`.

The React app is served by Vite at `http://localhost:5173`. Register or sign in there, then enter a session ID. Students join their scheduled session from this screen; mentors open a session assigned to them. Both participants enter the same session ID to share the Monaco editor.

- `GET /api/health/live` checks that the API process is running.
- `GET /api/health/ready` checks that the API can connect to PostgreSQL.

### Day 11 production containers

The production Compose file builds the FastAPI API and React frontend, starts PostgreSQL with a persistent volume, and waits for each dependency's health check. To try the stack locally:

```bash
cp .env.production.example .env.production
# Replace the example database password and JWT secret.
docker compose --env-file .env.production -f compose.production.yaml up --build -d
```

Open `http://localhost:8080`. The web container proxies API and WebSocket traffic to FastAPI. Keep `.env.production` private. Put the web endpoint behind an HTTPS reverse proxy before exposing it publicly; browser camera and screen sharing require a secure context. Use one API replica because live room and presence state is kept in process memory. Configure a TURN relay for reliable calls across restrictive networks.

### Day 12 database migrations

The backend uses Alembic to track schema changes. Production applies migrations before starting FastAPI. Local development keeps automatic table creation enabled; to manage schema changes locally, run `cd backend && alembic upgrade head` after activating the virtual environment. Create future revisions with `alembic revision --autogenerate -m "describe the change"` and review the generated migration before committing it.

If you deployed the Day 11 stack before this migration was added, back up the database first. Its tables were created automatically and have no Alembic version record. If they match the Day 12 initial schema, run `docker compose --env-file .env.production -f compose.production.yaml run --rm api alembic stamp head` once before upgrading; this marks the existing schema as the initial revision without changing tables.

### Day 13 session dashboard

Mentors can schedule sessions from the dashboard by selecting an active student and a local date and time. Students and mentors see their own scheduled sessions there; students join with one click and mentors open the shared room. `GET /api/users/students` returns active student names and IDs to authenticated mentors only.

### Day 14 session completion

Either participant can choose **End session** in the editor room and confirm. The server marks it completed, lets a pending code snapshot finish saving, and closes both participants' room connections. The ended session stays visible in the dashboard and can no longer be joined.

### Day 15 session history

The session list includes both participant names and can be filtered by scheduled, active, or completed status. `GET /api/sessions` returns the names alongside session details while still limiting results to the signed-in participant's own sessions.

### Day 16 reschedule and cancellation

Mentors can change the time of a scheduled session. Either participant can cancel a scheduled session. Active, completed, and cancelled sessions cannot be rescheduled or reopened; cancelled sessions remain in history with their own status filter.

### Day 17 session feedback

After a session is completed, the assigned student can leave or update a 1–5 rating and an optional comment. Both participants can view the saved feedback from session history. Production startup applies the Alembic migration that creates the feedback table.

### Day 18 private mentor notes

Mentors can save a session agenda and private follow-up notes from their dashboard. The notes are stored separately from student-visible feedback, and both read and write endpoints verify the signed-in user is the assigned mentor.

### Day 19 account settings

Users can change their display name and password from account settings. Password changes require the current password and invalidate all existing access tokens for that account, so the user must sign in again. The token-version table is created by Alembic migration `0004_user_token_versions`.

### Day 20 dashboard summary

The dashboard shows role-scoped counts of total, scheduled, active, completed, and cancelled sessions, plus the feedback count and average rating. `GET /api/dashboard/summary` calculates these values from the signed-in user's sessions.

### Day 21 in-app notifications

Users get persistent dashboard notifications when the other participant schedules, reschedules, cancels, joins, or ends a session, and when a student leaves feedback. The notification panel shows unread counts and lets each user mark their own notifications as read. Migration `0005_user_notifications` creates the notification store.

### Day 2 authentication

- `POST /api/auth/register` creates a mentor or student account.
- `POST /api/auth/login` accepts OAuth2 form fields (`username` is the account email, plus `password`) and returns a bearer token.
- `GET /api/auth/me` returns the signed-in user's profile and role. Send the token in the `Authorization: Bearer <token>` header.
- `POST /api/sessions/create` lets an authenticated mentor schedule a session for an active student using `student_id` and timezone-aware `scheduled_at`.
- `POST /api/sessions/join` lets the assigned student start their scheduled session using `session_id`.
- `POST /api/sessions/end` lets either participant end the session using `session_id`.
- `GET /api/sessions` lists only the signed-in user's sessions, with optional `status`, `limit`, and `offset` query parameters.
- `GET /api/sessions/{session_id}` returns a session only to its mentor or assigned student.

Passwords are stored as Argon2 hashes. Tokens expire after 30 minutes. Keep the JWT secret out of source control and set a strong secret through the environment in deployed environments.

### Day 5 collaborative editor

The editor connects to `WS /ws/session/{session_id}` with the signed-in user's bearer token and verifies that the user is one of that session's participants. Clients send JSON messages shaped like `{"type":"code","content":"...","language":"python"}`. Updates are throttled in the browser, broadcast to room participants, and saved as the latest code snapshot for that session. Participant names and cursor positions are shared while connected. Live rooms and cursor presence use FastAPI process memory, so live collaboration requires one backend process; saved code snapshots survive a backend restart.

### Day 6 session chat

Chat reuses the authenticated session WebSocket with messages shaped like `{"type":"chat","message":"Hello"}`. Each accepted message is saved to PostgreSQL before it is broadcast to the session participants. `GET /api/sessions/{session_id}/messages` loads recent history for a participant.

### Day 7 editor presence and saved code

The editor shows connected participants and their cursor locations. The backend saves the latest code and selected language for each session to `code_snapshots` after a short typing pause, then reloads that snapshot when someone reconnects.

### Day 8 WebRTC signaling

The authenticated session WebSocket relays targeted WebRTC offers, answers, ICE candidates, and hangups only between connected session participants. The browser handles camera/microphone media peer-to-peer. The current client uses a demo STUN server; networks that block direct peer connections need a configured TURN relay for reliable calls.

### Day 9 screen sharing

During an active call, choose **Share screen** and select a screen, window, or browser tab in the browser prompt. The peer connection swaps its outgoing video track to the selected display and restores the camera when sharing ends. Screen capture prompts for permission each time and needs a secure browser context; use HTTPS when deployed.

### Day 10 reconnect behavior

The editor reconnects its session WebSocket with a capped exponential backoff after transient network drops. It resynchronizes the code snapshot, sends any local edits made while offline, reloads chat history, and restores room presence. Expired sign-in or ended sessions stop retrying and ask the user to sign in again.

### Start the frontend

```bash
cd frontend
npm install
npm run dev
```

Vite proxies `/api` requests and `/ws` WebSocket upgrades to the FastAPI server on port 8000.

## Day-by-day delivery

Each day's scope is completed and reviewed before it is committed and pushed. The next day's work starts after that checkpoint.

## Current scope

Completed milestones include the project foundation, JWT authentication, session management, the collaborative code editor, persisted session chat, WebRTC signaling and peer video calls, and screen sharing. Deployment remains a later milestone.
