from fastapi import APIRouter, Depends, HTTPException, Response
from .backups import Snapshot, legacy_export
from .controllers import (
    AuthController,
    ClosetController,
    MigrationController,
    OutfitController,
    RecommendationController,
    SettingsController,
)
from .middlewares import AuthenticatedUser, get_current_user, get_deletion_user, get_writing_user
from .models import (
    AuthTokenOut,
    BackupMigrationPayload,
    MigrationResult,
    RecommendationRequest,
    UserLoginIn,
    UserRegisterIn,
    WardrobeItemIn,
    WardrobeItemOut,
    WardrobeOutfitIn,
    WardrobeOutfitOut,
    WardrobeSettingsIn,
)
from .store import WardrobeStore


def build_routers(get_store_dep) -> list[APIRouter]:
    auth_router = APIRouter(prefix="/api/auth", tags=["auth"])
    account_router = APIRouter(prefix="/api", tags=["account"])
    closet_router = APIRouter(prefix="/api/items", tags=["items"])
    outfit_router = APIRouter(prefix="/api/outfits", tags=["outfits"])
    settings_router = APIRouter(prefix="/api/settings", tags=["settings"])
    recommendation_router = APIRouter(prefix="/api/recommendations", tags=["recommendations"])
    migration_router = APIRouter(prefix="/api/migrate", tags=["migration"])

    @auth_router.post("/register", response_model=AuthTokenOut)
    def register(
        payload: UserRegisterIn,
        store: WardrobeStore = Depends(get_store_dep),
    ):
        return AuthController.register(payload, store)

    @auth_router.post("/login", response_model=AuthTokenOut)
    def login(
        payload: UserLoginIn,
        store: WardrobeStore = Depends(get_store_dep),
    ):
        return AuthController.login(payload, store)

    @account_router.delete("/account")
    def delete_account(
        user: AuthenticatedUser = Depends(get_deletion_user),
        store: WardrobeStore = Depends(get_store_dep),
    ):
        return AuthController.delete_account(user.user_id, store)

    @closet_router.get("", response_model=list[WardrobeItemOut])
    def list_items(
        user: AuthenticatedUser = Depends(get_current_user),
        store: WardrobeStore = Depends(get_store_dep),
    ):
        return ClosetController.list_items(user.user_id, store)

    @closet_router.get("/{item_id}", response_model=WardrobeItemOut)
    def get_item(
        item_id: str,
        user: AuthenticatedUser = Depends(get_current_user),
        store: WardrobeStore = Depends(get_store_dep),
    ):
        return ClosetController.get_item(user.user_id, item_id, store)

    @closet_router.put("/{item_id}", response_model=WardrobeItemOut)
    def upsert_item(
        item_id: str,
        item: WardrobeItemIn,
        user: AuthenticatedUser = Depends(get_writing_user, scope="function"),
        store: WardrobeStore = Depends(get_store_dep),
    ):
        return ClosetController.upsert_item(user.user_id, item_id, item, store)

    @closet_router.delete("/{item_id}")
    def delete_item(
        item_id: str,
        user: AuthenticatedUser = Depends(get_current_user),
        store: WardrobeStore = Depends(get_store_dep),
    ):
        return ClosetController.delete_item(user.user_id, item_id, store)

    @closet_router.get("/{item_id}/photo")
    def get_item_photo(
        item_id: str,
        user: AuthenticatedUser = Depends(get_current_user),
        store: WardrobeStore = Depends(get_store_dep),
    ):
        return ClosetController.get_photo(user.user_id, item_id, store)

    @outfit_router.get("", response_model=list[WardrobeOutfitOut])
    def list_outfits(
        user: AuthenticatedUser = Depends(get_current_user),
        store: WardrobeStore = Depends(get_store_dep),
    ):
        return OutfitController.list_outfits(user.user_id, store)

    @outfit_router.put("/{outfit_id}", response_model=WardrobeOutfitOut)
    def upsert_outfit(
        outfit_id: str,
        outfit: WardrobeOutfitIn,
        user: AuthenticatedUser = Depends(get_writing_user, scope="function"),
        store: WardrobeStore = Depends(get_store_dep),
    ):
        return OutfitController.upsert_outfit(user.user_id, outfit_id, outfit, store)

    @outfit_router.delete("/{outfit_id}")
    def delete_outfit(
        outfit_id: str,
        user: AuthenticatedUser = Depends(get_current_user),
        store: WardrobeStore = Depends(get_store_dep),
    ):
        return OutfitController.delete_outfit(user.user_id, outfit_id, store)

    @settings_router.get("", response_model=WardrobeSettingsIn)
    def get_settings(
        user: AuthenticatedUser = Depends(get_current_user),
        store: WardrobeStore = Depends(get_store_dep),
    ):
        return SettingsController.get_settings(user.user_id, store)

    @settings_router.put("", response_model=WardrobeSettingsIn)
    def update_settings(
        settings: WardrobeSettingsIn,
        user: AuthenticatedUser = Depends(get_writing_user, scope="function"),
        store: WardrobeStore = Depends(get_store_dep),
    ):
        return SettingsController.update_settings(user.user_id, settings, store)

    @recommendation_router.post("")
    def recommend_outfits(
        req: RecommendationRequest,
        user: AuthenticatedUser = Depends(get_current_user),
        store: WardrobeStore = Depends(get_store_dep),
    ):
        return RecommendationController.recommend(user.user_id, req, store)

    @account_router.put("/backup")
    def save_backup(
        snapshot: Snapshot,
        user: AuthenticatedUser = Depends(get_writing_user, scope="function"),
        store: WardrobeStore = Depends(get_store_dep),
    ):
        store.save_backup(user.user_id, snapshot)
        return {"verified": True, "items": len(snapshot.items), "outfits": len(snapshot.outfits)}

    @account_router.get("/backup")
    def load_backup(response: Response, user: AuthenticatedUser = Depends(get_current_user),
                    store: WardrobeStore = Depends(get_store_dep)):
        response.headers["Cache-Control"] = "no-store"
        snapshot = store.load_backup(user.user_id)
        if snapshot is None:
            snapshot = legacy_export(store, user.user_id)
        if snapshot is None:
            raise HTTPException(404, "This account has no cloud backup yet.")
        return snapshot

    @migration_router.post("", response_model=MigrationResult)
    def migrate_local_backup(
        payload: BackupMigrationPayload,
        user: AuthenticatedUser = Depends(get_writing_user, scope="function"),
        store: WardrobeStore = Depends(get_store_dep),
    ):
        return MigrationController.migrate_backup(user.user_id, payload, store)

    return [
        auth_router,
        account_router,
        closet_router,
        outfit_router,
        settings_router,
        recommendation_router,
        migration_router,
    ]
