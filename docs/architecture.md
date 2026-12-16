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
    uuid session_id FK
    text code
    string language
    datetime created_at
  }
```

This is the initial data model, to be refined when implementing authentication and session behavior. `CODE_SNAPSHOTS` is optional; it is for saved checkpoints, not every keystroke.

## Day 2 authentication flow

Registration validates the email, display name, password length, and selected role, then stores an Argon2 password hash in `users`. Login accepts an email and password, verifies the hash, and returns a short-lived signed JWT. Protected routes decode the bearer token, load the current user from PostgreSQL, and can apply a mentor or student role guard. The API never returns the password hash.

## Day 3 session behavior

Mentors create scheduled sessions for active student accounts. The assigned student can join a session, which changes its state from `scheduled` to `active` and records the start time. Either participant can end it; ending records `ended_at` and changes the state to `completed`. Participants can list their own sessions or view a specific session; only the assigned mentor and student can view or change it.


## Day 5 collaborative editor

The browser opens an authenticated WebSocket room for a session. FastAPI checks the bearer token and confirms the user is the assigned mentor or student before joining the room. Monaco sends complete document text after a 100 ms pause in typing; FastAPI stores the latest text in process memory and broadcasts it to the other room connections. This simple last-write-wins approach is single-process and not durable yet.

## Day 6 session chat

Chat shares the authenticated session WebSocket room with editor updates. Incoming chat text is validated, stored in the PostgreSQL `messages` table, then broadcast to room participants with the sender name and timestamp. `GET /api/sessions/{session_id}/messages` returns recent history only to a session participant.
