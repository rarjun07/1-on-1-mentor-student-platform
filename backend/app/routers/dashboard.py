from fastapi import APIRouter, Depends
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.database import get_db
from app.models import MentoringSession, SessionFeedback, SessionStatus, User, UserRole
from app.schemas import DashboardSummary

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


@router.get("/summary", response_model=DashboardSummary)
def read_dashboard_summary(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    participant_column = (
        MentoringSession.mentor_id
        if current_user.role == UserRole.MENTOR
        else MentoringSession.student_id
    )
    session_counts = db.execute(
        select(
            func.count(MentoringSession.id),
            func.coalesce(func.sum(case((MentoringSession.status == SessionStatus.SCHEDULED, 1), else_=0)), 0),
            func.coalesce(func.sum(case((MentoringSession.status == SessionStatus.ACTIVE, 1), else_=0)), 0),
            func.coalesce(func.sum(case((MentoringSession.status == SessionStatus.COMPLETED, 1), else_=0)), 0),
            func.coalesce(func.sum(case((MentoringSession.status == SessionStatus.CANCELLED, 1), else_=0)), 0),
        ).where(participant_column == current_user.id)
    ).one()

    feedback_count, average_rating = db.execute(
        select(func.count(SessionFeedback.id), func.avg(SessionFeedback.rating))
        .join(MentoringSession, SessionFeedback.session_id == MentoringSession.id)
        .where(participant_column == current_user.id)
    ).one()

    return DashboardSummary(
        total_sessions=session_counts[0],
        scheduled_sessions=session_counts[1],
        active_sessions=session_counts[2],
        completed_sessions=session_counts[3],
        cancelled_sessions=session_counts[4],
        feedback_count=feedback_count,
        average_rating=float(average_rating) if average_rating is not None else None,
    )
