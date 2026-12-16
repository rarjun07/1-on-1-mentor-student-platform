from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.database import get_db
from app.models import MentoringSession, Message, User
from app.schemas import MessageResponse

router = APIRouter(prefix="/api/sessions", tags=["chat"])


@router.get("/{session_id}/messages", response_model=list[MessageResponse])
def list_session_messages(
    session_id: UUID,
    limit: int = Query(default=100, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    mentoring_session = db.scalar(
        select(MentoringSession).where(MentoringSession.id == session_id)
    )
    if mentoring_session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    if current_user.id not in (mentoring_session.mentor_id, mentoring_session.student_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You are not part of this session")

    rows = db.execute(
        select(Message, User.display_name)
        .join(User, Message.sender_id == User.id)
        .where(Message.session_id == session_id)
        .order_by(Message.created_at.desc())
        .limit(limit)
        .offset(offset)
    ).all()
    rows.reverse()
    return [
        MessageResponse(
            id=message.id,
            sender_id=message.sender_id,
            sender_name=display_name,
            message=message.body,
            created_at=message.created_at,
        )
        for message, display_name in rows
    ]
