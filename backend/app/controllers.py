from __future__ import annotations
from datetime import datetime, timezone
import uuid
from fastapi import HTTPException, status
from pymongo.errors import DuplicateKeyError
from .middlewares import create_access_token, hash_password, verify_password
from .models import (
    AuthTokenOut,
    BackupMigrationPayload,
    MigrationResult,
    RecommendationRequest,
    UserLoginIn,
    UserRecord,
    UserRegisterIn,
    WardrobeItemIn,
    WardrobeItemOut,
    WardrobeOutfitIn,
    WardrobeOutfitOut,
    WardrobeSettingsIn,
)
from .recommendations import generate_server_recommendations
from .store import WardrobeStore


class AuthController:
    @staticmethod
    def register(payload: UserRegisterIn, store: WardrobeStore) -> AuthTokenOut:
        email = payload.email.strip().lower()
        if store.get_user_by_email(email):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this email already exists.",
            )
        user_id = f"usr-{uuid.uuid4()}"
        user = UserRecord(
            userId=user_id,
            email=email,
            passwordHash=hash_password(payload.password),
            createdAt=datetime.now(timezone.utc).isoformat(),
        )
        try:
            store.create_user(user)
        except DuplicateKeyError as exc:
            raise HTTPException(status_code=409, detail="An account with this email already exists.") from exc
        token = create_access_token(user_id, email)
        return AuthTokenOut(accessToken=token, userId=user_id, email=email)

    @staticmethod
    def login(payload: UserLoginIn, store: WardrobeStore) -> AuthTokenOut:
        email = payload.email.strip().lower()
        user = store.get_user_by_email(email)
        if not user or not verify_password(payload.password, user.passwordHash) or store.account_status(user.userId) != "active":
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid email or password.",
            )
        token = create_access_token(user.userId, user.email)
        return AuthTokenOut(accessToken=token, userId=user.userId, email=user.email)

    @staticmethod
    def delete_account(user_id: str, store: WardrobeStore) -> dict:
        store.delete_account_data(user_id)
        return {"deleted": True, "userId": user_id}


class ClosetController:
    @staticmethod
    def list_items(user_id: str, store: WardrobeStore) -> list[WardrobeItemOut]:
        return store.list_items(user_id)

    @staticmethod
    def get_item(user_id: str, item_id: str, store: WardrobeStore) -> WardrobeItemOut:
        item = store.get_item(user_id, item_id)
        if not item:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found.")
        return item

    @staticmethod
    def upsert_item(
        user_id: str, item_id: str, item: WardrobeItemIn, store: WardrobeStore
    ) -> WardrobeItemOut:
        if item.id != item_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Path item_id must match body id.",
            )
        return store.upsert_item(user_id, item)

    @staticmethod
    def delete_item(user_id: str, item_id: str, store: WardrobeStore) -> dict:
        if not store.delete_item(user_id, item_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found.")
        return {"deleted": True, "id": item_id}

    @staticmethod
    def get_photo(user_id: str, item_id: str, store: WardrobeStore) -> dict:
        item = store.get_item(user_id, item_id)
        if not item:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found.")
        photo = store.get_photo(user_id, item_id)
        return {"itemId": item_id, "photo": photo}


class OutfitController:
    @staticmethod
    def list_outfits(user_id: str, store: WardrobeStore) -> list[WardrobeOutfitOut]:
        return store.list_outfits(user_id)

    @staticmethod
    def upsert_outfit(
        user_id: str, outfit_id: str, outfit: WardrobeOutfitIn, store: WardrobeStore
    ) -> WardrobeOutfitOut:
        if outfit.id != outfit_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Path outfit_id must match body id.",
            )
        return store.upsert_outfit(user_id, outfit)

    @staticmethod
    def delete_outfit(user_id: str, outfit_id: str, store: WardrobeStore) -> dict:
        if not store.delete_outfit(user_id, outfit_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Outfit not found.")
        return {"deleted": True, "id": outfit_id}


class SettingsController:
    @staticmethod
    def get_settings(user_id: str, store: WardrobeStore) -> WardrobeSettingsIn:
        return store.get_settings(user_id)

    @staticmethod
    def update_settings(
        user_id: str, settings: WardrobeSettingsIn, store: WardrobeStore
    ) -> WardrobeSettingsIn:
        return store.upsert_settings(user_id, settings)


class RecommendationController:
    @staticmethod
    def recommend(
        user_id: str, req: RecommendationRequest, store: WardrobeStore
    ) -> dict:
        items = store.list_items(user_id)
        outfits = store.list_outfits(user_id)
        settings = store.get_settings(user_id)
        return generate_server_recommendations(
            items,
            outfits,
            settings.colorPairs,
            occasion=req.occasion,
            season=req.season,
            weather=req.weather,
            comfort=req.comfort,
            limit=req.limit,
            seed=req.seed,
        )


class MigrationController:
    @staticmethod
    def migrate_backup(
        user_id: str, payload: BackupMigrationPayload, store: WardrobeStore
    ) -> MigrationResult:
        photos_imported = 0
        for item in payload.items:
            store.upsert_item(user_id, item)
            if item.photoDataUrl:
                photos_imported += 1

        for outfit in payload.outfits:
            store.upsert_outfit(user_id, outfit)

        if payload.settings:
            store.upsert_settings(user_id, payload.settings)

        stored_items = store.list_items(user_id)
        stored_ids = {i.id for i in stored_items}
        expected_ids = {i.id for i in payload.items}
        verified = expected_ids.issubset(stored_ids)

        return MigrationResult(
            verified=verified,
            itemsImported=len(payload.items),
            outfitsImported=len(payload.outfits),
            photosImported=photos_imported,
        )
