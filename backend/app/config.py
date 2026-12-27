import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    mongodb_uri: str
    mongodb_db_name: str
    jwt_secret: str
    jwt_expires_minutes: int
    cors_origins: list[str]


def get_settings() -> Settings:
    origins = [
        o.strip()
        for o in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",")
        if o.strip()
    ]
    return Settings(
        mongodb_uri=os.getenv("MONGODB_URI", ""),
        mongodb_db_name=os.getenv("MONGODB_DB_NAME", "ai_wardrobe"),
        jwt_secret=os.getenv("JWT_SECRET", ""),
        jwt_expires_minutes=int(os.getenv("JWT_EXPIRES_MINUTES", "10080")),
        cors_origins=origins,
    )
