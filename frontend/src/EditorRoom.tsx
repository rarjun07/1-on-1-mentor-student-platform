import Editor, { type OnMount } from "@monaco-editor/react";
import type { editor as MonacoEditor } from "monaco-editor";
import { useEffect, useRef, useState, type FormEvent } from "react";

import VideoCallPanel from "./VideoCallPanel";
import type { InboundRtcSignal, PresenceUser } from "./types";

type EditorRoomProps = {
  token: string;
  sessionId: string;
  userId: string;
  userName: string;
  onLeave: () => void;
  onSessionEnded: () => void;
};

type ConnectionState = "connecting" | "connected" | "reconnecting" | "disconnected";
type ChatMessage = {
  id: string;
  sender_id: string;
  sender_name: string;
  message: string;
  created_at: string;
};

async function responseError(response: Response): Promise<string> {
  try {
    const data = await response.json();
    return typeof data.detail === "string" ? data.detail : "The request could not be completed.";
  } catch {
    return "The request could not be completed.";
  }
}

export default function EditorRoom({ token, sessionId, userId, userName, onLeave, onSessionEnded }: EditorRoomProps) {
  const [language, setLanguage] = useState("python");
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [message, setMessage] = useState("");
  const [characterCount, setCharacterCount] = useState(0);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  const [presenceUsers, setPresenceUsers] = useState<PresenceUser[]>([]);
  const [rtcSignals, setRtcSignals] = useState<InboundRtcSignal[]>([]);
  const [roomSocket, setRoomSocket] = useState<WebSocket | null>(null);
  const [endingSession, setEndingSession] = useState(false);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const applyingRemoteChange = useRef(false);
  const sendTimer = useRef<number | undefined>(undefined);
  const cursorTimer = useRef<number | undefined>(undefined);
  const cursorSubscription = useRef<{ dispose: () => void } | null>(null);
  const remoteDecorationIds = useRef<string[]>([]);
  const presenceRef = useRef<PresenceUser[]>([]);
  const rtcSignalSequence = useRef(0);
  const pendingLocalEdit = useRef<{ content: string; language: string } | null>(null);
  const sessionEnded = useRef(false);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  function renderRemoteCursors(users: PresenceUser[]) {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model) return;

    const decorations: MonacoEditor.IModelDeltaDecoration[] = users
      .filter((user) => user.user_id !== userId)
      .map((user) => {
        const line = Math.max(1, Math.min(user.line, model.getLineCount()));
        const column = Math.max(1, Math.min(user.column, model.getLineMaxColumn(line)));
        return {
          range: {
            startLineNumber: line,
            startColumn: column,
            endLineNumber: line,
            endColumn: column,
          },
          options: {
            after: {
              content: `▏${user.name}`,
              inlineClassName: `remote-cursor-label remote-cursor-${user.color}`,
            },
            hoverMessage: { value: `${user.name} (${user.role})` },
          },
        };
      });
    remoteDecorationIds.current = editor.deltaDecorations(remoteDecorationIds.current, decorations);
  }

  function sendCursor(line: number, column: number) {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "cursor", line, column }));
    }
  }

  const mountEditor: OnMount = (editor) => {
    editorRef.current = editor;
    renderRemoteCursors(presenceRef.current);
    cursorSubscription.current?.dispose();
    cursorSubscription.current = editor.onDidChangeCursorPosition(({ position }) => {
      if (cursorTimer.current !== undefined) window.clearTimeout(cursorTimer.current);
      cursorTimer.current = window.setTimeout(
        () => sendCursor(position.lineNumber, position.column),
        120,
      );
    });
  };

  useEffect(() => {
    const socketScheme = window.location.protocol === "https:" ? "wss:" : "ws:";
    const socketUrl = `${socketScheme}//${window.location.host}/ws/session/${sessionId}`;
    let disposed = false;
    let reconnectTimer: number | undefined;
    let retryDelay = 500;
    let currentSocket: WebSocket | null = null;

    const connect = () => {
      if (disposed) return;
      setConnection(retryDelay === 500 ? "connecting" : "reconnecting");
      const socket = new WebSocket(socketUrl, ["bearer", `token.${token}`]);
      currentSocket = socket;
      socketRef.current = socket;
      setRoomSocket(socket);

      socket.onopen = () => {
        retryDelay = 500;
        setConnection("connected");
        setMessage("");
        const position = editorRef.current?.getPosition();
        if (position) sendCursor(position.lineNumber, position.column);
      };
      socket.onmessage = (event) => {
        try {
          const incoming = JSON.parse(event.data) as {
            type?: string;
            content?: string;
            language?: string;
            detail?: string;
            users?: PresenceUser[];
            id?: string;
            sender_id?: string;
            sender_name?: string;
            message?: string;
            created_at?: string;
            from_user_id?: string;
            from_name?: string;
            signal?: InboundRtcSignal["signal"];
          };
          if ((incoming.type === "sync" || incoming.type === "code") && typeof incoming.content === "string") {
            const pending = pendingLocalEdit.current;
            const content = pending?.content ?? incoming.content;
            const nextLanguage = pending?.language ?? incoming.language;
            setCharacterCount(content.length);
            if (["python", "javascript", "typescript"].includes(nextLanguage ?? "")) {
              setLanguage(nextLanguage!);
            }
            if (editorRef.current && editorRef.current.getValue() !== content) {
              applyingRemoteChange.current = true;
              editorRef.current.setValue(content);
              applyingRemoteChange.current = false;
            }
            renderRemoteCursors(presenceRef.current);
            if (pending && socket.readyState === WebSocket.OPEN) {
              if (sendTimer.current !== undefined) window.clearTimeout(sendTimer.current);
              socket.send(JSON.stringify({ type: "code", content: pending.content, language: pending.language }));
              pendingLocalEdit.current = null;
            }
          } else if (incoming.type === "language" && ["python", "javascript", "typescript"].includes(incoming.language ?? "")) {
            setLanguage(incoming.language!);
          } else if (incoming.type === "presence" && Array.isArray(incoming.users)) {
            presenceRef.current = incoming.users;
            setPresenceUsers(incoming.users);
            renderRemoteCursors(incoming.users);
          } else if (
            incoming.type === "rtc_signal" && incoming.from_user_id &&
            incoming.from_name && incoming.signal
          ) {
            rtcSignalSequence.current += 1;
            setRtcSignals((current) => [...current, {
              id: rtcSignalSequence.current,
              from_user_id: incoming.from_user_id!,
              from_name: incoming.from_name!,
              signal: incoming.signal!,
            }]);
          } else if (
            incoming.type === "chat" && incoming.id && incoming.sender_id &&
            incoming.sender_name && incoming.message && incoming.created_at
          ) {
            const chatMessage: ChatMessage = {
              id: incoming.id,
              sender_id: incoming.sender_id,
              sender_name: incoming.sender_name,
              message: incoming.message,
              created_at: incoming.created_at,
            };
            setChatMessages((current) => {
              if (current.some((item) => item.id === chatMessage.id)) return current;
              return [...current, chatMessage];
            });
          } else if (incoming.type === "error") {
            setMessage(incoming.detail ?? "The editor sent an invalid message.");
          } else if (incoming.type === "session_ended") {
            sessionEnded.current = true;
            setConnection("disconnected");
            onSessionEnded();
          }
        } catch {
          setMessage("Received an unreadable editor update.");
        }
      };
      socket.onerror = () => setMessage("Connection interrupted. Reconnecting…");
      socket.onclose = (event) => {
        if (socketRef.current === socket) {
          socketRef.current = null;
          setRoomSocket(null);
        }
        if (disposed || sessionEnded.current) return;
        if (event.code === 1008) {
          setConnection("disconnected");
          setMessage("Sign-in expired or this session has ended. Sign in again to reconnect.");
          return;
        }
        setConnection("reconnecting");
        reconnectTimer = window.setTimeout(connect, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 8000);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      if (sendTimer.current !== undefined) window.clearTimeout(sendTimer.current);
      if (cursorTimer.current !== undefined) window.clearTimeout(cursorTimer.current);
      cursorSubscription.current?.dispose();
      socketRef.current = null;
      setRoomSocket(null);
      currentSocket?.close();
    };
  }, [sessionId, token]);

  useEffect(() => {
    if (connection !== "connected") return;
    const controller = new AbortController();
    fetch(`/api/sessions/${sessionId}/messages?limit=100`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load chat history.");
        return (await response.json()) as ChatMessage[];
      })
      .then((history) => {
        setChatMessages((current) => {
          const messages = new Map(current.map((item) => [item.id, item]));
          for (const item of history) messages.set(item.id, item);
          return [...messages.values()].sort(
            (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
          );
        });
      })
      .catch((historyError: unknown) => {
        if (historyError instanceof DOMException && historyError.name === "AbortError") return;
        setMessage(historyError instanceof Error ? historyError.message : "Could not load chat history.");
      });
    return () => controller.abort();
  }, [connection, sessionId, token]);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [chatMessages]);

  function handleEditorChange(value: string | undefined) {
    if (applyingRemoteChange.current) return;
    const content = value ?? "";
    setCharacterCount(content.length);
    pendingLocalEdit.current = { content, language };
    if (sendTimer.current !== undefined) window.clearTimeout(sendTimer.current);
    sendTimer.current = window.setTimeout(() => {
      const socket = socketRef.current;
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "code", content, language }));
        pendingLocalEdit.current = null;
      }
    }, 100);
  }

  function changeLanguage(nextLanguage: string) {
    setLanguage(nextLanguage);
    pendingLocalEdit.current = {
      content: editorRef.current?.getValue() ?? "",
      language: nextLanguage,
    };
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "language", language: nextLanguage }));
      pendingLocalEdit.current = null;
    }
  }

  function sendChatMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = chatDraft.trim();
    const socket = socketRef.current;
    if (!text) return;
    if (socket?.readyState !== WebSocket.OPEN) {
      setMessage("Reconnect to the editor room before sending a message.");
      return;
    }
    socket.send(JSON.stringify({ type: "chat", message: text }));
    setChatDraft("");
  }

  async function endSession() {
    if (!window.confirm("End this mentoring session for both participants?")) return;
    setEndingSession(true);
    setMessage("");
    try {
      const response = await fetch("/api/sessions/end", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ session_id: sessionId }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      sessionEnded.current = true;
      onSessionEnded();
    } catch (endError) {
      setMessage(endError instanceof Error ? endError.message : "Could not end this session.");
    } finally {
      setEndingSession(false);
    }
  }

  return (
    <main className="editor-page">
      <header className="editor-topbar">
        <a className="brand-mark" href="/" aria-label="Mentor–Student Platform home">M</a>
        <div className="editor-session-label">
          <strong>Shared coding room</strong>
          <span>Session {sessionId.slice(0, 8)}</span>
        </div>
        <div className={`connection-pill connection-${connection}`}>
          <span className="status-dot" />
          {connection}
        </div>
        <button className="quiet-button" onClick={onLeave} type="button">Leave room</button>
        <button className="end-session-button" onClick={() => void endSession()} disabled={endingSession} type="button">
          {endingSession ? "Ending…" : "End session"}
        </button>
      </header>
      <section className="editor-workspace">
        <div className="editor-heading-row">
          <div>
            <p className="eyebrow">LIVE COLLABORATION</p>
            <h1 className="editor-title">Think through the code together.</h1>
            <p className="editor-description">Edits sync with everyone connected to this mentoring session.</p>
          </div>
          <label className="language-control">
            <span>Language</span>
            <select value={language} onChange={(event) => changeLanguage(event.target.value)}>
              <option value="python">Python</option>
              <option value="javascript">JavaScript</option>
              <option value="typescript">TypeScript</option>
            </select>
          </label>
        </div>
        <div className="room-presence" aria-label="People in this editor room">
          <span className="presence-label">In this room</span>
          {presenceUsers.map((person) => (
            <span className={`presence-chip presence-${person.color}`} key={person.user_id}>
              <i />{person.user_id === userId ? `${userName} (you)` : person.name}
            </span>
          ))}
        </div>
        <VideoCallPanel
          socket={roomSocket}
          userId={userId}
          partner={presenceUsers.find((person) => person.user_id !== userId) ?? null}
          signals={rtcSignals}
        />
        <div className="collaboration-grid">
          <div className="editor-frame">
            <div className="editor-toolbar">
              <div className="editor-window-dots"><i /><i /><i /></div>
              <span>main.{language === "python" ? "py" : language === "typescript" ? "ts" : "js"}</span>
              <span className="editor-count">{characterCount.toLocaleString()} characters</span>
            </div>
            <Editor
              height="min(68vh, 720px)"
              language={language}
              theme="vs-dark"
              onMount={mountEditor}
              onChange={handleEditorChange}
              options={{
                automaticLayout: true,
                fontSize: 14,
                minimap: { enabled: false },
                scrollBeyondLastLine: false,
                tabSize: 4,
                wordWrap: "on",
              }}
            />
            <footer className="editor-footer">
              <span>Last-write-wins sync · Updates are sent after a short pause in typing</span>
              {message && <span className="editor-message" role="status">{message}</span>}
            </footer>
          </div>
          <aside className="chat-panel" aria-label="Session chat">
            <div className="chat-header">
              <div>
                <p className="eyebrow">SESSION CHAT</p>
                <h2>Messages</h2>
              </div>
              <span className="chat-message-count">{chatMessages.length}</span>
            </div>
            <div className="chat-history" aria-live="polite" aria-relevant="additions">
              {chatMessages.length === 0 ? (
                <p className="chat-empty">Say hello or share a thought about the code.</p>
              ) : chatMessages.map((chatMessage) => (
                <article
                  className={`chat-message ${chatMessage.sender_id === userId ? "chat-message-mine" : ""}`}
                  key={chatMessage.id}
                >
                  <div className="chat-message-meta">
                    <strong>{chatMessage.sender_id === userId ? "You" : chatMessage.sender_name}</strong>
                    <time dateTime={chatMessage.created_at}>
                      {new Date(chatMessage.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </time>
                  </div>
                  <p>{chatMessage.message}</p>
                </article>
              ))}
              <div ref={chatBottomRef} />
            </div>
            <form className="chat-compose" onSubmit={sendChatMessage}>
              <input
                aria-label="Write a chat message"
                maxLength={2000}
                placeholder="Write a message…"
                value={chatDraft}
                onChange={(event) => setChatDraft(event.target.value)}
              />
              <button aria-label="Send message" disabled={!chatDraft.trim()} type="submit">Send</button>
            </form>
          </aside>
        </div>
      </section>
    </main>
  );
}
