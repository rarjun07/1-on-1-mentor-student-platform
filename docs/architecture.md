# Day 1 architecture

```mermaid
flowchart LR
  Browser[React + TypeScript]
  API[FastAPI]
  ORM[SQLAlchemy]
  DB[(PostgreSQL)]

  Browser -->|REST /api| API
  API --> ORM
  ORM --> DB
  API -.->|Day 2: JWT auth| Browser
  Browser -->|WebSocket /ws/session/ID| WS[FastAPI room manager]
  WS --> DB
  WS --> State[In-memory session code]
  Browser -.->|Later: WebRTC media| Browser
```

The browser handles the user interface and, later, WebRTC media. FastAPI owns application APIs and the authenticated WebSocket editor room. PostgreSQL stores users, mentoring sessions, messages, and optional code snapshots. The React dev server forwards `/api` requests to FastAPI during local development.

The Vite dev server also proxies `/ws` upgrades to FastAPI during local development.

## Initial ER model

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : mentors
  USERS ||--o{ SESSIONS : students
  SESSIONS ||--o{ MESSAGES : contains
  USERS ||--o{ MESSAGES : sends
  SESSIONS ||--o{ CODE_SNAPSHOTS : stores

  USERS {
    uuid id PK
    string email UK
    string display_name
    string role
    string hashed_password
    boolean is_active
    datetime created_at
  }
  SESSIONS {
    uuid id PK
    uuid mentor_id FK
    uuid student_id FK
    string status
    datetime scheduled_at
    datetime started_at
    datetime ended_at
    datetime created_at
  }
  MESSAGES {
    uuid id PK
    uuid session_id FK
    uuid sender_id FK
    text body
    datetime created_at
  }
  CODE_SNAPSHOTS {
    uuid id PK
    uuid session_id FK UK
    text code
    string language
    datetime updated_at
  }
```

This is the initial data model, to be refined as the project grows. `CODE_SNAPSHOTS` stores the latest code and language for a session, not a record for every keystroke.

## Day 2 authentication flow

Registration validates the email, display name, password length, and selected role, then stores an Argon2 password hash in `users`. Login accepts an email and password, verifies the hash, and returns a short-lived signed JWT. Protected routes decode the bearer token, load the current user from PostgreSQL, and can apply a mentor or student role guard. The API never returns the password hash.

## Day 3 session behavior

Mentors create scheduled sessions for active student accounts. The assigned student can join a session, which changes its state from `scheduled` to `active` and records the start time. Either participant can end it; ending records `ended_at` and changes the state to `completed`. Participants can list their own sessions or view a specific session; only the assigned mentor and student can view or change it.


## Day 5 collaborative editor

The browser opens an authenticated WebSocket room for a session. FastAPI checks the bearer token and confirms the user is the assigned mentor or student before joining the room. Monaco sends complete document text after a 100 ms pause in typing; FastAPI broadcasts it to the other room connections and saves the latest code snapshot after a short typing pause. The backend also shares participant names, roles, colors, and cursor positions. Live room state uses process memory and requires one backend process; saved code snapshots survive a restart.

## Day 6 session chat

Chat shares the authenticated session WebSocket room with editor updates. Incoming chat text is validated, stored in the PostgreSQL `messages` table, then broadcast to room participants with the sender name and timestamp. `GET /api/sessions/{session_id}/messages` returns recent history only to a session participant.

## Day 7 editor presence and persistence

Each editor connection announces its participant details and cursor position. The server broadcasts room presence as cursors move and removes participants when they disconnect. Code and language changes are debounced before the latest per-session snapshot is written to PostgreSQL. This preserves the document across a backend restart while live cursor and WebSocket room state remain process-local.


## Day 8 WebRTC signaling

The browser captures audio/video and negotiates a peer connection. It sends SDP offers and answers, trickled ICE candidates, and hangups through the authenticated session WebSocket, which routes each signal to the selected connected participant. Media flows peer-to-peer and does not pass through FastAPI. The demo client has a STUN server configured; production deployments need TURN credentials for networks where direct connectivity fails.

## Day 9 screen sharing

When a participant explicitly starts screen sharing, the browser asks them to select a display source and `RTCRtpSender.replaceTrack()` switches the outgoing video from the camera to the display. When screen sharing ends, the camera track is restored. This is a direct media-track switch and does not require a new signaling exchange.

## Day 10 integration recovery

The browser reconnects the session WebSocket using a capped exponential backoff after transient disconnects. On reconnect, the server sends current code and room presence; the browser restores its latest unsent local edit and reloads persisted chat history. Authentication failures and completed sessions stop retrying so the user can sign in again or leave the ended session.

## Day 11 deployment containers

The production Compose stack runs PostgreSQL, a single FastAPI process, and an Nginx container serving the built React app. Nginx proxies `/api` and `/ws` to the API, including WebSocket upgrade headers. Health checks gate startup, and the database uses a named persistent volume. Deploy behind HTTPS and keep production secrets outside source control. A single API replica is required while room and presence state lives in process memory.

## Day 12 schema migrations

Alembic owns the production schema history. The API container runs `alembic upgrade head` before Uvicorn, and disables SQLAlchemy's development-only `create_all` startup behavior. Local development retains automatic table creation for a simple setup. Existing Day 11 databases need a one-time `stamp head` after confirming their schema matches the initial migration.

## Day 13 scheduling dashboard

The React dashboard loads each signed-in user's sessions. Mentors can request a directory of active student names and schedule sessions using local date/time inputs converted to timezone-aware UTC timestamps. Students join an assigned scheduled session from their list, while mentors open its room. The student directory endpoint is mentor-only and returns no email addresses.

## Day 14 session completion

An authenticated participant can complete a session through the existing end endpoint. The server commits the completed state, waits for any pending code snapshot write, notifies connected room clients, and closes their WebSockets. This prevents participants from continuing collaboration or reconnecting to a completed session.

## Day 15 session history

The participant-scoped session list joins mentor and student names for display and supports the existing status filter. The React dashboard can locally filter loaded sessions by scheduled, active, and completed states without exposing another user's contact details.

## Day 16 reschedule and cancellation

Mentors may update the timezone-aware time while a session is scheduled. Either assigned participant can move a scheduled session to `cancelled`. The status uses the existing bounded string column, so this enum addition does not require a database schema migration. Cancelled sessions stay in participant history and are rejected by the join endpoint.

## Day 17 session feedback

Completed sessions can have one feedback record, uniquely keyed by session. Only the assigned student can create or update its 1–5 rating and optional comment; both session participants can read it. Alembic migration `0002_session_feedback` creates the table, student index, and database rating constraint.

## Day 18 private mentor notes

Each session can have one mentor-only agenda and note record. The API checks the authenticated mentor owns the session on every read and write; student roles are rejected before note data is queried. Alembic migration `0003_mentor_session_notes` creates the private notes table.

## Day 19 account settings

Users can update their display name or change their password after verifying the current password. JWTs include a token version checked against `user_token_versions`; changing a password increments that version, revoking previously issued access tokens. Migration `0004_user_token_versions` adds the version table without changing existing user rows.

## Day 20 dashboard summary

An authenticated summary endpoint aggregates session counts by lifecycle status and feedback count/average for only the signed-in user's mentor or student sessions. The dashboard refreshes these metrics after session actions.

## Day 21 in-app notifications

Session lifecycle and feedback actions create persisted notifications for the affected participant. Read/list/count endpoints scope every query by the authenticated user. Migration `0005_user_notifications` adds the notification table and user index; notifications do not include private mentor notes.
