from uuid import UUID

from sqlalchemy.orm import Session

from app.models import UserNotification


def add_notification(
    db: Session,
    *,
    user_id: UUID,
    notification_type: str,
    message: str,
    session_id: UUID | None,
) -> None:
    db.add(UserNotification(
        user_id=user_id,
        session_id=session_id,
        notification_type=notification_type,
        message=message[:300],
    ))
