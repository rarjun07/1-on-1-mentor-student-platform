from fastapi import FastAPI, HTTPException
from sqlalchemy import text

from app.database import engine

app = FastAPI(
    title="Mentor–Student Platform API",
    description="Backend API for 1-on-1 mentoring sessions.",
    version="0.1.0",
)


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
