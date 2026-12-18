from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import require_role
from app.database import get_db
from app.models import MentorSessionNotes, MentoringSession, User, UserRole
from app.schemas import MentorSessionNotesRequest, MentorSessionNotesResponse

router = APIRouter(prefix="/api/sessions", tags=["mentor notes"])


def get_mentor_session(db: Session, session_id: UUID, mentor: User) -> MentoringSession:
    session = db.scalar(select(MentoringSession).where(MentoringSession.id == session_id))
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    if session.mentor_id != mentor.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You are not the mentor for this session")
    return session


@router.get("/{session_id}/mentor-notes", response_model=MentorSessionNotesResponse | None)
def read_mentor_notes(
    session_id: UUID,
    db: Session = Depends(get_db),
    mentor: User = Depends(require_role(UserRole.MENTOR)),
):
    get_mentor_session(db, session_id, mentor)
    return db.scalar(select(MentorSessionNotes).where(MentorSessionNotes.session_id == session_id))


@router.put("/{session_id}/mentor-notes", response_model=MentorSessionNotesResponse)
def save_mentor_notes(
    session_id: UUID,
    payload: MentorSessionNotesRequest,
    db: Session = Depends(get_db),
    mentor: User = Depends(require_role(UserRole.MENTOR)),
):
    get_mentor_session(db, session_id, mentor)
    mentor_notes = db.scalar(select(MentorSessionNotes).where(MentorSessionNotes.session_id == session_id))
    now = datetime.now(timezone.utc)
    agenda = payload.agenda.strip()
    notes = payload.notes.strip()
    if mentor_notes is None:
        mentor_notes = MentorSessionNotes(
            session_id=session_id,
            mentor_id=mentor.id,
            agenda=agenda,
            notes=notes,
            updated_at=now,
        )
        db.add(mentor_notes)
    else:
        mentor_notes.agenda = agenda
        mentor_notes.notes = notes
        mentor_notes.updated_at = now
    db.commit()
    db.refresh(mentor_notes)
    return mentor_notes
