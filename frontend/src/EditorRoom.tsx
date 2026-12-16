import Editor, { type OnMount } from "@monaco-editor/react";
import { useEffect, useRef, useState, type FormEvent } from "react";

type EditorRoomProps = {
  token: string;
  sessionId: string;
  userId: string;
  onLeave: () => void;
};

type ConnectionState = "connecting" | "connected" | "disconnected";
type ChatMessage = {
  id: string;
  sender_id: string;
  sender_name: string;
  message: string;
  created_at: string;
};

export default function EditorRoom({ token, sessionId, userId, onLeave }: EditorRoomProps) {
  const [language, setLanguage] = useState("python");
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [message, setMessage] = useState("");
  const [characterCount, setCharacterCount] = useState(0);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const applyingRemoteChange = useRef(false);
  const sendTimer = useRef<number | undefined>(undefined);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  const mountEditor: OnMount = (editor) => {
    editorRef.current = editor;
  };

  useEffect(() => {
    const socketScheme = window.location.protocol === "https:" ? "wss:" : "ws:";
    const socketUrl = `${socketScheme}//${window.location.host}/ws/session/${sessionId}`;
    const socket = new WebSocket(socketUrl, ["bearer", `token.${token}`]);
    socketRef.current = socket;
    setConnection("connecting");
    setMessage("");

    socket.onopen = () => setConnection("connected");
    socket.onmessage = (event) => {
      try {
        const incoming = JSON.parse(event.data) as {
          type?: string;
          content?: string;
          detail?: string;
          id?: string;
          sender_id?: string;
          sender_name?: string;
          message?: string;
          created_at?: string;
        };
        if ((incoming.type === "sync" || incoming.type === "code") && typeof incoming.content === "string") {
          setCharacterCount(incoming.content.length);
          if (editorRef.current && editorRef.current.getValue() !== incoming.content) {
            applyingRemoteChange.current = true;
            editorRef.current.setValue(incoming.content);
            applyingRemoteChange.current = false;
          }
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
        }
      } catch {
        setMessage("Received an unreadable editor update.");
      }
    };
    socket.onerror = () => setMessage("Could not connect to the editor room.");
    socket.onclose = () => setConnection("disconnected");

    return () => {
      if (sendTimer.current !== undefined) window.clearTimeout(sendTimer.current);
      socketRef.current = null;
      socket.close();
    };
  }, [sessionId, token]);

  useEffect(() => {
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
  }, [sessionId, token]);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [chatMessages]);

  function handleEditorChange(value: string | undefined) {
    if (applyingRemoteChange.current) return;
    const content = value ?? "";
    setCharacterCount(content.length);
    if (sendTimer.current !== undefined) window.clearTimeout(sendTimer.current);
    sendTimer.current = window.setTimeout(() => {
      const socket = socketRef.current;
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "code", content }));
      }
    }, 100);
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
            <select value={language} onChange={(event) => setLanguage(event.target.value)}>
              <option value="python">Python</option>
              <option value="javascript">JavaScript</option>
              <option value="typescript">TypeScript</option>
            </select>
          </label>
        </div>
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
