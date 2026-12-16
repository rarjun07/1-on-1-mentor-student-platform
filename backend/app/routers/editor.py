from uuid import UUID

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from app.auth import get_user_from_access_token
from app.database import SessionLocal
from app.models import MentoringSession, SessionStatus, User

router = APIRouter(tags=["collaborative editor"])
MAX_CODE_CHARACTERS = 100_000


class EditorConnectionManager:
    def __init__(self) -> None:
        self.rooms: dict[UUID, set[WebSocket]] = {}
        self.documents: dict[UUID, str] = {}

    async def connect(self, room_id: UUID, websocket: WebSocket) -> None:
        await websocket.accept(subprotocol="bearer")
        self.rooms.setdefault(room_id, set()).add(websocket)
        await websocket.send_json(
            {"type": "sync", "content": self.documents.get(room_id, "")}
        )

    def disconnect(self, room_id: UUID, websocket: WebSocket) -> None:
        room = self.rooms.get(room_id)
        if room is None:
            return
        room.discard(websocket)
        if not room:
            self.rooms.pop(room_id, None)

    async def broadcast_code(self, room_id: UUID, sender: WebSocket, content: str) -> None:
        self.documents[room_id] = content
        message = {"type": "code", "content": content}
        stale_connections: list[WebSocket] = []
        for connection in tuple(self.rooms.get(room_id, ())):
            if connection is sender:
                continue
            try:
                await connection.send_json(message)
            except WebSocketDisconnect:
                stale_connections.append(connection)
        for connection in stale_connections:
            self.disconnect(room_id, connection)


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

    await editor_manager.connect(session_id, websocket)
    try:
        while True:
            message = await websocket.receive_json()
            if not isinstance(message, dict) or message.get("type") != "code":
                await websocket.send_json({"type": "error", "detail": "Unsupported editor message"})
                continue
            content = message.get("content")
            if not isinstance(content, str):
                await websocket.send_json({"type": "error", "detail": "Code content must be text"})
                continue
            if len(content) > MAX_CODE_CHARACTERS:
                await websocket.send_json({"type": "error", "detail": "Code exceeds the 100,000 character limit"})
                await websocket.close(code=1009)
                break
            await editor_manager.broadcast_code(session_id, websocket, content)
    except WebSocketDisconnect:
        pass
    finally:
        editor_manager.disconnect(session_id, websocket)
