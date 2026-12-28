from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pymongo.errors import ConnectionFailure, PyMongoError

from .config import get_settings
from .db import create_mongo_client, ensure_mongo_indexes
from .middlewares import SecurityHeadersMiddleware
from .routes import build_routers
from .ai import router as ai_router
from .sync import router as sync_router
from .store import MongoWardrobeStore, WardrobeStore, get_store


def create_app(*, test_store: WardrobeStore | None = None) -> FastAPI:
    settings = get_settings()

    @asynccontextmanager
    async def lifespan(app):
        if not settings.jwt_secret.strip() or settings.jwt_expires_minutes <= 0:
            raise RuntimeError("Set JWT_SECRET and a positive JWT_EXPIRES_MINUTES.")
        if test_store is not None:
            app.state.store = test_store
            yield
            return
        if not settings.mongodb_uri.strip() or not settings.mongodb_db_name.strip():
            raise RuntimeError("Set MONGODB_URI and MONGODB_DB_NAME to use the cloud API.")

        client = create_mongo_client(settings.mongodb_uri)
        try:
            db = client[settings.mongodb_db_name]
            ensure_mongo_indexes(db)
            store = MongoWardrobeStore(db)
            store.resume_account_deletions()
            app.state.store = store
            yield
        finally:
            client.close()

    app = FastAPI(title="AI Wardrobe API (Phase 2 - MongoDB)", version="0.2.0", lifespan=lifespan)
    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(ConnectionFailure)
    async def database_unavailable(request, exc):
        return JSONResponse({"detail": "Wardrobe database unavailable."}, status_code=503)

    @app.get("/live")
    def live():
        return {"status": "ok"}

    @app.get("/health")
    @app.get("/ready")
    def ready(store: WardrobeStore = Depends(get_store)):
        try:
            store.ping()
        except PyMongoError:
            return JSONResponse({"status": "unavailable", "database": store.backend_name}, status_code=503)
        return {"status": "ok", "phase": "2", "database": store.backend_name}

    app.include_router(ai_router)
    app.include_router(sync_router)
    for router in build_routers(get_store):
        app.include_router(router)

    return app


app = create_app()
