from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session, aliased

from app.auth import get_current_user, require_role
from app.database import get_db
from app.routers.editor import editor_manager
from app.models import MentoringSession, SessionStatus, User, UserRole
from app.notifications import add_notification
from app.schemas import (
    SessionActionRequest,
    SessionCreateRequest,
    SessionListItem,
    SessionResponse,
    SessionScheduleUpdate,
)

router = APIRouter(prefix="/api/sessions", tags=["sessions"])


def get_session_or_404(db: Session, session_id: UUID) -> MentoringSession:
    mentoring_session = db.scalar(
        select(MentoringSession).where(MentoringSession.id == session_id)
    )
    if mentoring_session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    return mentoring_session


def ensure_participant(mentoring_session: MentoringSession, user: User) -> None:
    if user.id not in (mentoring_session.mentor_id, mentoring_session.student_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You are not part of this session")


@router.get("", response_model=list[SessionListItem])
def list_sessions(
    session_status: SessionStatus | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    mentor_user = aliased(User)
    student_user = aliased(User)
    participant_column = (
        MentoringSession.mentor_id
        if current_user.role == UserRole.MENTOR
        else MentoringSession.student_id
    )
    statement = (
        select(MentoringSession, mentor_user.display_name, student_user.display_name)
        .join(mentor_user, MentoringSession.mentor_id == mentor_user.id)
        .join(student_user, MentoringSession.student_id == student_user.id)
        .where(participant_column == current_user.id)
    )
    if session_status is not None:
        statement = statement.where(MentoringSession.status == session_status)
    statement = statement.order_by(MentoringSession.scheduled_at.desc()).limit(limit).offset(offset)
    rows = db.execute(statement).all()
    return [
        SessionListItem(
            **SessionResponse.model_validate(session).model_dump(),
            mentor_name=mentor_name,
            student_name=student_name,
        )
        for session, mentor_name, student_name in rows
    ]


@router.post("/create", response_model=SessionResponse, status_code=status.HTTP_201_CREATED)
def create_session(
    payload: SessionCreateRequest,
    db: Session = Depends(get_db),
    mentor: User = Depends(require_role(UserRole.MENTOR)),
):
    if payload.scheduled_at <= datetime.now(timezone.utc):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Session time must be in the future",
        )
    student = db.scalar(select(User).where(User.id == payload.student_id))
    if student is None or student.role != UserRole.STUDENT or not student.is_active:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Active student not found")

    mentoring_session = MentoringSession(
        mentor_id=mentor.id,
        student_id=student.id,
        scheduled_at=payload.scheduled_at,
    )
    db.add(mentoring_session)
    db.flush()
    add_notification(
        db,
        user_id=student.id,
        notification_type="session_scheduled",
        message=f"{mentor.display_name} scheduled a session for {payload.scheduled_at.isoformat()}.",
        session_id=mentoring_session.id,
    )
    db.commit()
    db.refresh(mentoring_session)
    return mentoring_session


@router.post("/join", response_model=SessionResponse)
def join_session(
    payload: SessionActionRequest,
    db: Session = Depends(get_db),
    student: User = Depends(require_role(UserRole.STUDENT)),
):
    mentoring_session = get_session_or_404(db, payload.session_id)
    if mentoring_session.student_id != student.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This session is assigned to another student")
    if mentoring_session.status == SessionStatus.COMPLETED:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Session has already ended")
    if mentoring_session.status == SessionStatus.CANCELLED:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Session has been cancelled")

    if mentoring_session.status == SessionStatus.SCHEDULED:
        mentoring_session.status = SessionStatus.ACTIVE
        mentoring_session.start_time = datetime.now(timezone.utc)
        add_notification(
            db,
            user_id=mentoring_session.mentor_id,
            notification_type="session_joined",
            message=f"{student.display_name} joined your mentoring session.",
            session_id=mentoring_session.id,
        )
        db.commit()
        db.refresh(mentoring_session)
    return mentoring_session


@router.patch("/{session_id}/schedule", response_model=SessionResponse)
def reschedule_session(
    session_id: UUID,
    payload: SessionScheduleUpdate,
    db: Session = Depends(get_db),
    mentor: User = Depends(require_role(UserRole.MENTOR)),
):
    mentoring_session = get_session_or_404(db, session_id)
    if mentoring_session.mentor_id != mentor.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You are not the mentor for this session")
    if mentoring_session.status != SessionStatus.SCHEDULED:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Only scheduled sessions can be rescheduled")
    if payload.scheduled_at <= datetime.now(timezone.utc):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Session time must be in the future",
        )
    mentoring_session.scheduled_at = payload.scheduled_at
    add_notification(
        db,
        user_id=mentoring_session.student_id,
        notification_type="session_rescheduled",
        message=f"Your session was rescheduled to {payload.scheduled_at.isoformat()}.",
        session_id=mentoring_session.id,
    )
    db.commit()
    db.refresh(mentoring_session)
    return mentoring_session


@router.post("/{session_id}/cancel", response_model=SessionResponse)
def cancel_session(
    session_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    mentoring_session = get_session_or_404(db, session_id)
    ensure_participant(mentoring_session, current_user)
    if mentoring_session.status == SessionStatus.CANCELLED:
        return mentoring_session
    if mentoring_session.status != SessionStatus.SCHEDULED:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Only scheduled sessions can be cancelled")
    mentoring_session.status = SessionStatus.CANCELLED
    other_participant_id = (
        mentoring_session.student_id
        if current_user.id == mentoring_session.mentor_id
        else mentoring_session.mentor_id
    )
    add_notification(
        db,
        user_id=other_participant_id,
        notification_type="session_cancelled",
        message=f"{current_user.display_name} cancelled the scheduled session.",
        session_id=mentoring_session.id,
    )
    db.commit()
    db.refresh(mentoring_session)
    return mentoring_session


@router.post("/end", response_model=SessionResponse)
async def end_session(
    payload: SessionActionRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    mentoring_session = get_session_or_404(db, payload.session_id)
    ensure_participant(mentoring_session, current_user)
    newly_completed = mentoring_session.status != SessionStatus.COMPLETED
    if mentoring_session.status != SessionStatus.COMPLETED or mentoring_session.ended_at is None:
        mentoring_session.status = SessionStatus.COMPLETED
        mentoring_session.ended_at = mentoring_session.ended_at or datetime.now(timezone.utc)
        if newly_completed:
            other_participant_id = (
                mentoring_session.student_id
                if current_user.id == mentoring_session.mentor_id
                else mentoring_session.mentor_id
            )
            add_notification(
                db,
                user_id=other_participant_id,
                notification_type="session_completed",
                message=f"{current_user.display_name} ended the mentoring session.",
                session_id=mentoring_session.id,
            )
        db.commit()
        db.refresh(mentoring_session)
    await editor_manager.end_room(payload.session_id, mentoring_session.ended_at.isoformat())
    return mentoring_session


@router.get("/{session_id}", response_model=SessionResponse)
def read_session(
    session_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    mentoring_session = get_session_or_404(db, session_id)
    ensure_participant(mentoring_session, current_user)
    return mentoring_session
