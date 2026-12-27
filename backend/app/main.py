from functools import lru_cache
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from .config import get_settings
from .db import create_mongo_client, ensure_mongo_indexes
from .middlewares import SecurityHeadersMiddleware
from .routes import build_routers
from .store import InMemoryWardrobeStore, MongoWardrobeStore, WardrobeStore


@lru_cache(maxsize=1)
def get_default_store() -> WardrobeStore:
    settings = get_settings()
    if settings.mongodb_uri:
        client = create_mongo_client(settings.mongodb_uri)
        db = client[settings.mongodb_db_name]
        ensure_mongo_indexes(db)
        return MongoWardrobeStore(db)
    return InMemoryWardrobeStore()


def get_store() -> WardrobeStore:
    return get_default_store()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="AI Wardrobe API (Phase 2 - MongoDB)", version="0.2.0")

    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/health")
    def health():
        return {"status": "ok", "phase": "2", "database": "mongodb"}

    for router in build_routers(get_store):
        app.include_router(router)

    return app


app = create_app()
