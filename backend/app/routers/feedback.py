from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import get_current_user, require_role
from app.database import get_db
from app.models import MentoringSession, SessionFeedback, SessionStatus, User, UserRole
from app.notifications import add_notification
from app.schemas import SessionFeedbackRequest, SessionFeedbackResponse

router = APIRouter(prefix="/api/sessions", tags=["session feedback"])


def get_session(db: Session, session_id: UUID) -> MentoringSession:
    session = db.scalar(select(MentoringSession).where(MentoringSession.id == session_id))
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    return session


@router.get("/{session_id}/feedback", response_model=SessionFeedbackResponse | None)
def read_session_feedback(
    session_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    session = get_session(db, session_id)
    if current_user.id not in (session.mentor_id, session.student_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You are not part of this session")
    if session.status != SessionStatus.COMPLETED:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Feedback is available after the session ends")
    return db.scalar(select(SessionFeedback).where(SessionFeedback.session_id == session_id))


@router.put("/{session_id}/feedback", response_model=SessionFeedbackResponse)
def save_session_feedback(
    session_id: UUID,
    payload: SessionFeedbackRequest,
    db: Session = Depends(get_db),
    student: User = Depends(require_role(UserRole.STUDENT)),
):
    session = get_session(db, session_id)
    if session.student_id != student.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the assigned student can leave feedback")
    if session.status != SessionStatus.COMPLETED:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Feedback is available after the session ends")

    feedback = db.scalar(select(SessionFeedback).where(SessionFeedback.session_id == session_id))
    now = datetime.now(timezone.utc)
    comment = payload.comment.strip()
    if feedback is None:
        feedback = SessionFeedback(
            session_id=session_id,
            student_id=student.id,
            rating=payload.rating,
            comment=comment,
            created_at=now,
            updated_at=now,
        )
        db.add(feedback)
        add_notification(
            db,
            user_id=session.mentor_id,
            notification_type="session_feedback",
            message=f"{student.display_name} left feedback for your mentoring session.",
            session_id=session_id,
        )
    else:
        feedback.rating = payload.rating
        feedback.comment = comment
        feedback.updated_at = now
    db.commit()
    db.refresh(feedback)
    return feedback
