from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from sqlalchemy import text

from app.config import AUTO_CREATE_SCHEMA
from app.database import Base, engine
from app.routers.auth import router as auth_router
from app.routers.dashboard import router as dashboard_router
from app.routers.editor import router as editor_router
from app.routers.feedback import router as feedback_router
from app.routers.messages import router as messages_router
from app.routers.mentor_notes import router as mentor_notes_router
from app.routers.notifications import router as notifications_router
from app.routers.sessions import router as sessions_router
from app.routers.users import router as users_router
from app import models  # noqa: F401 - registers models with SQLAlchemy metadata


@asynccontextmanager
async def lifespan(_: FastAPI):
    if AUTO_CREATE_SCHEMA:
        Base.metadata.create_all(bind=engine)
    yield

app = FastAPI(
    title="Mentor–Student Platform API",
    description="Backend API for 1-on-1 mentoring sessions.",
    version="0.1.0",
    lifespan=lifespan,
)
app.include_router(auth_router)
app.include_router(dashboard_router)
app.include_router(sessions_router)
app.include_router(editor_router)
app.include_router(messages_router)
app.include_router(users_router)
app.include_router(feedback_router)
app.include_router(mentor_notes_router)
app.include_router(notifications_router)


@app.get("/api/health/live", tags=["health"])
def liveness_check():
    return {"status": "ok"}


@app.get("/api/health/ready", tags=["health"])
def readiness_check():
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Database is unavailable") from exc
    return {"status": "ready", "database": "connected"}
