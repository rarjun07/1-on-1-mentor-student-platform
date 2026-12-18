"""Add private mentor session notes.

Revision ID: 0003_mentor_session_notes
Revises: 0002_session_feedback
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0003_mentor_session_notes"
down_revision: Union[str, None] = "0002_session_feedback"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "mentor_session_notes",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("session_id", sa.Uuid(), nullable=False),
        sa.Column("mentor_id", sa.Uuid(), nullable=False),
        sa.Column("agenda", sa.String(length=2000), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["session_id"], ["sessions.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["mentor_id"], ["users.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("session_id"),
    )
    op.create_index("ix_mentor_session_notes_mentor_id", "mentor_session_notes", ["mentor_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_mentor_session_notes_mentor_id", table_name="mentor_session_notes")
    op.drop_table("mentor_session_notes")
