import asyncio
import json
import logging
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from app.auth import get_user_from_access_token
from app.database import SessionLocal
from app.models import CodeSnapshot, MentoringSession, Message, SessionStatus, User

router = APIRouter(tags=["collaborative editor"])
MAX_CODE_CHARACTERS = 100_000
SUPPORTED_LANGUAGES = {"python", "javascript", "typescript"}
RTC_SIGNAL_TYPES = {"offer", "answer", "ice_candidate", "hangup"}
PRESENCE_COLORS = ("blue", "green", "purple", "orange", "pink")
logger = logging.getLogger(__name__)


class EditorConnectionManager:
    def __init__(self) -> None:
        self.rooms: dict[UUID, set[WebSocket]] = {}
        self.presence: dict[UUID, dict[WebSocket, dict[str, str | int]]] = {}
        self.documents: dict[UUID, str] = {}
        self.languages: dict[UUID, str] = {}
        self.save_tasks: dict[UUID, asyncio.Task[None]] = {}

    async def connect(
        self,
        room_id: UUID,
        websocket: WebSocket,
        *,
        user_id: UUID,
        user_name: str,
        user_role: str,
        color: str,
        initial_code: str,
        initial_language: str,
    ) -> None:
        if room_id not in self.documents:
            self.documents[room_id] = initial_code
            self.languages[room_id] = initial_language
        await websocket.accept(subprotocol="bearer")
        self.rooms.setdefault(room_id, set()).add(websocket)
        self.presence.setdefault(room_id, {})[websocket] = {
            "user_id": str(user_id),
            "name": user_name,
            "role": user_role,
            "color": color,
            "line": 1,
            "column": 1,
        }
        await websocket.send_json(
            {
                "type": "sync",
                "content": self.documents.get(room_id, ""),
                "language": self.languages.get(room_id, "python"),
            }
        )
        await self.broadcast_presence(room_id)

    async def disconnect(self, room_id: UUID, websocket: WebSocket) -> None:
        room = self.rooms.get(room_id)
        if room is None:
            return
        room.discard(websocket)
        self.presence.get(room_id, {}).pop(websocket, None)
        if not room:
            self.rooms.pop(room_id, None)
            self.presence.pop(room_id, None)
        await self.broadcast_presence(room_id)

    async def broadcast_code(
        self, room_id: UUID, sender: WebSocket, content: str, language: str
    ) -> None:
        self.documents[room_id] = content
        self.languages[room_id] = language
        self.schedule_snapshot_save(room_id, content, language)
        message = {"type": "code", "content": content, "language": language}
        stale_connections: list[WebSocket] = []
        for connection in tuple(self.rooms.get(room_id, ())):
            if connection is sender:
                continue
            try:
                await connection.send_json(message)
            except WebSocketDisconnect:
                stale_connections.append(connection)
        for connection in stale_connections:
            await self.disconnect(room_id, connection)

    async def set_language(self, room_id: UUID, sender: WebSocket, language: str) -> None:
        self.languages[room_id] = language
        self.schedule_snapshot_save(room_id, self.documents.get(room_id, ""), language)
        message = {"type": "language", "language": language}
        for connection in tuple(self.rooms.get(room_id, ())):
            if connection is sender:
                continue
            try:
                await connection.send_json(message)
            except WebSocketDisconnect:
                await self.disconnect(room_id, connection)

    async def update_cursor(
        self, room_id: UUID, websocket: WebSocket, line: int, column: int
    ) -> None:
        participant = self.presence.get(room_id, {}).get(websocket)
        if participant is None:
            return
        participant["line"] = line
        participant["column"] = column
        await self.broadcast_presence(room_id)

    async def broadcast_presence(self, room_id: UUID) -> None:
        users = list(self.presence.get(room_id, {}).values())
        payload = {"type": "presence", "users": users}
        stale_connections: list[WebSocket] = []
        for connection in tuple(self.rooms.get(room_id, ())):
            try:
                await connection.send_json(payload)
            except WebSocketDisconnect:
                stale_connections.append(connection)
        for connection in stale_connections:
            self.rooms.get(room_id, set()).discard(connection)
            self.presence.get(room_id, {}).pop(connection, None)

    async def broadcast_chat(self, room_id: UUID, payload: dict[str, str]) -> None:
        stale_connections: list[WebSocket] = []
        for connection in tuple(self.rooms.get(room_id, ())):
            try:
                await connection.send_json(payload)
            except WebSocketDisconnect:
                stale_connections.append(connection)
        for connection in stale_connections:
            await self.disconnect(room_id, connection)

    async def relay_rtc_signal(
        self,
        room_id: UUID,
        sender: WebSocket,
        target_user_id: UUID,
        signal: dict[str, object],
    ) -> None:
        sender_details = self.presence.get(room_id, {}).get(sender)
        recipients = [
            connection
            for connection, details in self.presence.get(room_id, {}).items()
            if details.get("user_id") == str(target_user_id)
        ]
        if sender_details is None or not recipients or target_user_id == UUID(sender_details["user_id"]):
            await sender.send_json({"type": "error", "detail": "The other participant is not connected"})
            return
        payload = {
            "type": "rtc_signal",
            "from_user_id": sender_details["user_id"],
            "from_name": sender_details["name"],
            "signal": signal,
        }
        for connection in recipients:
            await connection.send_json(payload)

    async def end_room(self, room_id: UUID, ended_at: str) -> None:
        pending_save = self.save_tasks.get(room_id)
        if pending_save is not None:
            try:
                await pending_save
            except asyncio.CancelledError:
                pass

        connections = tuple(self.rooms.get(room_id, ()))
        payload = {"type": "session_ended", "ended_at": ended_at}
        for connection in connections:
            try:
                await connection.send_json(payload)
            except (WebSocketDisconnect, RuntimeError):
                pass
        for connection in connections:
            try:
                await connection.close(code=1000, reason="Session ended")
            except RuntimeError:
                pass

        self.rooms.pop(room_id, None)
        self.presence.pop(room_id, None)
        self.documents.pop(room_id, None)
        self.languages.pop(room_id, None)

    def schedule_snapshot_save(self, room_id: UUID, code: str, language: str) -> None:
        existing_task = self.save_tasks.get(room_id)
        if existing_task is not None:
            existing_task.cancel()
        self.save_tasks[room_id] = asyncio.create_task(
            self.persist_snapshot_after_pause(room_id, code, language)
        )

    async def persist_snapshot_after_pause(
        self, room_id: UUID, code: str, language: str
    ) -> None:
        current_task = asyncio.current_task()
        try:
            await asyncio.sleep(0.8)
            with SessionLocal() as db:
                snapshot = db.scalar(
                    select(CodeSnapshot).where(CodeSnapshot.session_id == room_id)
                )
                if snapshot is None:
                    snapshot = CodeSnapshot(
                        session_id=room_id,
                        code=code,
                        language=language,
                        updated_at=datetime.now(timezone.utc),
                    )
                    db.add(snapshot)
                else:
                    snapshot.code = code
                    snapshot.language = language
                    snapshot.updated_at = datetime.now(timezone.utc)
                db.commit()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Could not save code snapshot for session %s", room_id)
        finally:
            if self.save_tasks.get(room_id) is current_task:
                self.save_tasks.pop(room_id, None)


editor_manager = EditorConnectionManager()


@router.websocket("/ws/session/{session_id}")
async def code_editor_socket(websocket: WebSocket, session_id: UUID):
    requested_protocols = websocket.scope.get("subprotocols", [])
    token = next(
        (protocol[6:] for protocol in requested_protocols if protocol.startswith("token.")),
        None,
    )
    if "bearer" not in requested_protocols or not token:
        await websocket.close(code=1008)
        return

    with SessionLocal() as db:
        try:
            user: User = get_user_from_access_token(token, db)
        except HTTPException:
            await websocket.close(code=1008)
            return

        mentoring_session = db.scalar(
            select(MentoringSession).where(MentoringSession.id == session_id)
        )
        if mentoring_session is None:
            await websocket.close(code=1008)
            return
        if user.id not in (mentoring_session.mentor_id, mentoring_session.student_id):
            await websocket.close(code=1008)
            return
        if mentoring_session.status == SessionStatus.COMPLETED:
            await websocket.close(code=1008)
            return
        snapshot = db.scalar(
            select(CodeSnapshot).where(CodeSnapshot.session_id == session_id)
        )
        user_id = user.id
        user_name = user.display_name
        user_role = user.role.value
        initial_code = snapshot.code if snapshot is not None else ""
        initial_language = snapshot.language if snapshot is not None else "python"
        color = PRESENCE_COLORS[int(user.id.hex[-2:], 16) % len(PRESENCE_COLORS)]

    await editor_manager.connect(
        session_id,
        websocket,
        user_id=user_id,
        user_name=user_name,
        user_role=user_role,
        color=color,
        initial_code=initial_code,
        initial_language=initial_language,
    )
    try:
        while True:
            message = await websocket.receive_json()
            if not isinstance(message, dict):
                await websocket.send_json({"type": "error", "detail": "Unsupported editor message"})
                continue
            if message.get("type") == "code":
                content = message.get("content")
                if not isinstance(content, str):
                    await websocket.send_json({"type": "error", "detail": "Code content must be text"})
                    continue
                if len(content) > MAX_CODE_CHARACTERS:
                    await websocket.send_json({"type": "error", "detail": "Code exceeds the 100,000 character limit"})
                    await websocket.close(code=1009)
                    break
                language = message.get("language", editor_manager.languages.get(session_id, "python"))
                if not isinstance(language, str) or language not in SUPPORTED_LANGUAGES:
                    await websocket.send_json({"type": "error", "detail": "Unsupported editor language"})
                    continue
                await editor_manager.broadcast_code(session_id, websocket, content, language)
            elif message.get("type") == "language":
                language = message.get("language")
                if not isinstance(language, str) or language not in SUPPORTED_LANGUAGES:
                    await websocket.send_json({"type": "error", "detail": "Unsupported editor language"})
                    continue
                await editor_manager.set_language(session_id, websocket, language)
            elif message.get("type") == "cursor":
                line = message.get("line")
                column = message.get("column")
                if not isinstance(line, int) or isinstance(line, bool) or not 1 <= line <= 1_000_000:
                    continue
                if not isinstance(column, int) or isinstance(column, bool) or not 1 <= column <= 1_000_000:
                    continue
                await editor_manager.update_cursor(session_id, websocket, line, column)
            elif message.get("type") == "rtc_signal":
                target_raw = message.get("target_user_id")
                signal = message.get("signal")
                if not isinstance(target_raw, str) or not isinstance(signal, dict):
                    await websocket.send_json({"type": "error", "detail": "Invalid WebRTC signal"})
                    continue
                signal_type = signal.get("type")
                if not isinstance(signal_type, str) or signal_type not in RTC_SIGNAL_TYPES:
                    await websocket.send_json({"type": "error", "detail": "Unsupported WebRTC signal type"})
                    continue
                try:
                    target_user_id = UUID(target_raw)
                    signal_size = len(json.dumps(signal))
                except (ValueError, TypeError):
                    await websocket.send_json({"type": "error", "detail": "Invalid WebRTC signal"})
                    continue
                if signal_size > 65_536:
                    await websocket.send_json({"type": "error", "detail": "WebRTC signal is too large"})
                    continue
                await editor_manager.relay_rtc_signal(
                    session_id, websocket, target_user_id, signal
                )
            elif message.get("type") == "chat":
                chat_text = message.get("message")
                if not isinstance(chat_text, str) or not chat_text.strip():
                    await websocket.send_json({"type": "error", "detail": "Chat message cannot be empty"})
                    continue
                chat_text = chat_text.strip()
                if len(chat_text) > 2000:
                    await websocket.send_json({"type": "error", "detail": "Chat message exceeds the 2,000 character limit"})
                    continue
                with SessionLocal() as db:
                    message_row = Message(
                        session_id=session_id,
                        sender_id=user.id,
                        body=chat_text,
                    )
                    db.add(message_row)
                    db.commit()
                    db.refresh(message_row)
                    chat_payload = {
                        "type": "chat",
                        "id": str(message_row.id),
                        "sender_id": str(user.id),
                        "sender_name": user.display_name,
                        "message": message_row.body,
                        "created_at": message_row.created_at.isoformat(),
                    }
                await editor_manager.broadcast_chat(session_id, chat_payload)
            else:
                await websocket.send_json({"type": "error", "detail": "Unsupported editor message"})
    except WebSocketDisconnect:
        pass
    finally:
        await editor_manager.disconnect(session_id, websocket)
