import Editor, { type OnMount } from "@monaco-editor/react";
import { useEffect, useRef, useState } from "react";

type EditorRoomProps = {
  token: string;
  sessionId: string;
  onLeave: () => void;
};

type ConnectionState = "connecting" | "connected" | "disconnected";

export default function EditorRoom({ token, sessionId, onLeave }: EditorRoomProps) {
  const [language, setLanguage] = useState("python");
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [message, setMessage] = useState("");
  const [characterCount, setCharacterCount] = useState(0);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const applyingRemoteChange = useRef(false);
  const sendTimer = useRef<number | undefined>(undefined);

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
        const incoming = JSON.parse(event.data) as { type?: string; content?: string; detail?: string };
        if ((incoming.type === "sync" || incoming.type === "code") && typeof incoming.content === "string") {
          setCharacterCount(incoming.content.length);
          if (editorRef.current && editorRef.current.getValue() !== incoming.content) {
            applyingRemoteChange.current = true;
            editorRef.current.setValue(incoming.content);
            applyingRemoteChange.current = false;
          }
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
      </section>
    </main>
  );
}
