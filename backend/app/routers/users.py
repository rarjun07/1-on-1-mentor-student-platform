from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import require_role
from app.database import get_db
from app.models import User, UserRole
from app.schemas import StudentOption

router = APIRouter(prefix="/api/users", tags=["users"])


@router.get("/students", response_model=list[StudentOption])
def list_students(
    db: Session = Depends(get_db),
    _: User = Depends(require_role(UserRole.MENTOR)),
):
    students = db.scalars(
        select(User)
        .where(User.role == UserRole.STUDENT, User.is_active.is_(True))
        .order_by(User.display_name, User.id)
    ).all()
    return [StudentOption(id=student.id, display_name=student.display_name) for student in students]
