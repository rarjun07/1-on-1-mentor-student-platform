from datetime import datetime
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, EmailStr, Field

from app.models import SessionStatus, UserRole


class RegisterRequest(BaseModel):
    email: EmailStr
    display_name: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=8, max_length=128)
    role: UserRole


class DisplayNameUpdate(BaseModel):
    display_name: str = Field(min_length=1, max_length=80)


class PasswordChangeRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    email: EmailStr
    display_name: str
    role: UserRole
    created_at: datetime


class StudentOption(BaseModel):
    id: UUID
    display_name: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class SessionCreateRequest(BaseModel):
    student_id: UUID
    scheduled_at: AwareDatetime


class SessionScheduleUpdate(BaseModel):
    scheduled_at: AwareDatetime


class SessionActionRequest(BaseModel):
    session_id: UUID


class SessionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    mentor_id: UUID
    student_id: UUID
    status: SessionStatus
    scheduled_at: AwareDatetime
    start_time: AwareDatetime | None
    ended_at: AwareDatetime | None
    created_at: AwareDatetime


class SessionListItem(SessionResponse):
    mentor_name: str
    student_name: str


class SessionFeedbackRequest(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str = Field(default="", max_length=1000)


class SessionFeedbackResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    session_id: UUID
    student_id: UUID
    rating: int
    comment: str
    created_at: datetime
    updated_at: datetime


class MentorSessionNotesRequest(BaseModel):
    agenda: str = Field(default="", max_length=2000)
    notes: str = Field(default="", max_length=10000)


class MentorSessionNotesResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    session_id: UUID
    mentor_id: UUID
    agenda: str
    notes: str
    updated_at: datetime


class DashboardSummary(BaseModel):
    total_sessions: int
    scheduled_sessions: int
    active_sessions: int
    completed_sessions: int
    cancelled_sessions: int
    feedback_count: int
    average_rating: float | None


class UserNotificationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    session_id: UUID | None
    notification_type: str
    message: str
    created_at: datetime
    read_at: datetime | None


class UnreadNotificationCount(BaseModel):
    unread_count: int


class MessageResponse(BaseModel):
    id: UUID
    sender_id: UUID
    sender_name: str
    message: str
    created_at: AwareDatetime
