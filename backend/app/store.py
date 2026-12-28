from __future__ import annotations
from datetime import datetime, timezone
from typing import Optional, Protocol
from fastapi import Request
from pymongo import timeout
from pymongo.database import Database
from .backups import MongoBackups, Snapshot
from .models import (
    UserRecord,
    WardrobeItemIn,
    WardrobeItemOut,
    WardrobeOutfitIn,
    WardrobeOutfitOut,
    WardrobeSettingsIn,
)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class WardrobeStore(Protocol):
    backend_name: str
    def has_settings(self, user_id: str) -> bool: ...
    def save_backup(self, user_id: str, snapshot: Snapshot) -> None: ...
    def load_backup(self, user_id: str) -> dict | None: ...
    def ping(self) -> None: ...
    def account_status(self, user_id: str) -> Optional[str]: ...
    def create_user(self, user: UserRecord) -> UserRecord: ...
    def get_user_by_email(self, email: str) -> Optional[UserRecord]: ...
    def list_items(self, user_id: str) -> list[WardrobeItemOut]: ...
    def get_item(self, user_id: str, item_id: str) -> Optional[WardrobeItemOut]: ...
    def upsert_item(self, user_id: str, item: WardrobeItemIn) -> WardrobeItemOut: ...
    def delete_item(self, user_id: str, item_id: str) -> bool: ...
    def get_photo(self, user_id: str, item_id: str) -> Optional[str]: ...
    def list_outfits(self, user_id: str) -> list[WardrobeOutfitOut]: ...
    def upsert_outfit(self, user_id: str, outfit: WardrobeOutfitIn) -> WardrobeOutfitOut: ...
    def delete_outfit(self, user_id: str, outfit_id: str) -> bool: ...
    def get_settings(self, user_id: str) -> WardrobeSettingsIn: ...
    def upsert_settings(self, user_id: str, settings: WardrobeSettingsIn) -> WardrobeSettingsIn: ...
    def delete_account_data(self, user_id: str) -> None: ...


def get_store(request: Request) -> WardrobeStore:
    return request.app.state.store


class InMemoryWardrobeStore:
    """User-scoped in-memory store mirroring MongoDB collections for unit tests."""

    backend_name = "memory"

    def ping(self) -> None:
        pass

    def account_status(self, user_id: str) -> Optional[str]:
        return "active" if any(u.userId == user_id for u in self._users.values()) else None

    def __init__(self) -> None:
        self._backups = {}
        self._users: dict[str, UserRecord] = {}
        self._items: dict[str, dict[str, WardrobeItemOut]] = {}
        self._photos: dict[str, dict[str, str]] = {}
        self._outfits: dict[str, dict[str, WardrobeOutfitOut]] = {}
        self._settings: dict[str, WardrobeSettingsIn] = {}
        self.deleted_user_ids: list[str] = []

    def save_backup(self, user_id: str, snapshot: Snapshot) -> None:
        self._backups[user_id] = snapshot.model_dump()

    def load_backup(self, user_id: str) -> dict | None:
        return self._backups.get(user_id)

    def create_user(self, user: UserRecord) -> UserRecord:
        self._users[user.email.lower()] = user
        return user

    def get_user_by_email(self, email: str) -> Optional[UserRecord]:
        return self._users.get(email.lower())

    def list_items(self, user_id: str) -> list[WardrobeItemOut]:
        user_items = self._items.get(user_id, {})
        user_photos = self._photos.get(user_id, {})
        result = []
        for item in user_items.values():
            copy = item.model_copy()
            copy.photoDataUrl = user_photos.get(item.id)
            result.append(copy)
        return result

    def get_item(self, user_id: str, item_id: str) -> Optional[WardrobeItemOut]:
        item = self._items.get(user_id, {}).get(item_id)
        if not item:
            return None
        copy = item.model_copy()
        copy.photoDataUrl = self._photos.get(user_id, {}).get(item_id)
        return copy

    def upsert_item(self, user_id: str, item: WardrobeItemIn) -> WardrobeItemOut:
        user_items = self._items.setdefault(user_id, {})
        user_photos = self._photos.setdefault(user_id, {})

        data = item.model_dump()
        photo = data.pop("photoDataUrl", None)
        if photo:
            user_photos[item.id] = photo
        else:
            user_photos.pop(item.id, None)

        stored = WardrobeItemOut(**data, photoDataUrl=photo, userId=user_id)
        user_items[item.id] = stored
        return stored

    def delete_item(self, user_id: str, item_id: str) -> bool:
        user_items = self._items.get(user_id, {})
        if item_id not in user_items:
            return False
        del user_items[item_id]
        self._photos.get(user_id, {}).pop(item_id, None)
        return True

    def get_photo(self, user_id: str, item_id: str) -> Optional[str]:
        if item_id not in self._items.get(user_id, {}):
            return None
        return self._photos.get(user_id, {}).get(item_id)

    def list_outfits(self, user_id: str) -> list[WardrobeOutfitOut]:
        return list(self._outfits.get(user_id, {}).values())

    def upsert_outfit(self, user_id: str, outfit: WardrobeOutfitIn) -> WardrobeOutfitOut:
        user_outfits = self._outfits.setdefault(user_id, {})
        stored = WardrobeOutfitOut(**outfit.model_dump(), userId=user_id)
        user_outfits[outfit.id] = stored
        return stored

    def delete_outfit(self, user_id: str, outfit_id: str) -> bool:
        user_outfits = self._outfits.get(user_id, {})
        if outfit_id not in user_outfits:
            return False
        del user_outfits[outfit_id]
        return True

    def has_settings(self, user_id: str) -> bool:
        return user_id in self._settings

    def get_settings(self, user_id: str) -> WardrobeSettingsIn:
        return self._settings.get(user_id, WardrobeSettingsIn())

    def upsert_settings(self, user_id: str, settings: WardrobeSettingsIn) -> WardrobeSettingsIn:
        self._settings[user_id] = settings
        return settings

    def delete_account_data(self, user_id: str) -> None:
        self._backups.pop(user_id, None)
        self._items.pop(user_id, None)
        self._photos.pop(user_id, None)
        self._outfits.pop(user_id, None)
        self._settings.pop(user_id, None)
        for email, u in list(self._users.items()):
            if u.userId == user_id:
                del self._users[email]
        self.deleted_user_ids.append(user_id)


class MongoWardrobeStore:
    """MongoDB persistence adapter with strict userId scoping on every query."""

    backend_name = "mongodb"

    def ping(self) -> None:
        with timeout(2):
            self.db.command("ping")

    def account_status(self, user_id: str) -> Optional[str]:
        doc = self.users.find_one({"userId": user_id}, {"status": 1})
        return doc.get("status", "active") if doc else None

    def resume_account_deletions(self) -> None:
        for user in self.users.find({"status": "deleting"}, {"userId": 1}):
            self.delete_account_data(user["userId"])

    def __init__(self, db: Database) -> None:
        self.db = db
        self.backups = MongoBackups(db)
        self.users = db["users"]
        self.items = db["wardrobe_items"]
        self.photos = db["wardrobe_photos"]
        self.outfits = db["wardrobe_outfits"]
        self.settings = db["wardrobe_settings"]

    def save_backup(self, user_id: str, snapshot: Snapshot) -> None:
        self.backups.save(user_id, snapshot)

    def load_backup(self, user_id: str) -> dict | None:
        return self.backups.load(user_id)

    def create_user(self, user: UserRecord) -> UserRecord:
        doc = user.model_dump()
        doc["email"] = doc["email"].lower()
        self.users.insert_one(doc)
        return user

    def get_user_by_email(self, email: str) -> Optional[UserRecord]:
        doc = self.users.find_one({"email": email.lower()}, {"_id": 0})
        return UserRecord(**doc) if doc else None

    def list_items(self, user_id: str) -> list[WardrobeItemOut]:
        item_docs = list(self.items.find({"userId": user_id}, {"_id": 0}))
        photo_docs = list(self.photos.find({"userId": user_id}, {"_id": 0}))
        photo_map = {p["itemId"]: p.get("photoDataUrl") for p in photo_docs}
        result = []
        for doc in item_docs:
            doc["photoDataUrl"] = photo_map.get(doc["id"])
            result.append(WardrobeItemOut(**doc))
        return result

    def get_item(self, user_id: str, item_id: str) -> Optional[WardrobeItemOut]:
        doc = self.items.find_one({"userId": user_id, "id": item_id}, {"_id": 0})
        if not doc:
            return None
        photo_doc = self.photos.find_one({"userId": user_id, "itemId": item_id}, {"_id": 0})
        doc["photoDataUrl"] = photo_doc.get("photoDataUrl") if photo_doc else None
        return WardrobeItemOut(**doc)

    def upsert_item(self, user_id: str, item: WardrobeItemIn) -> WardrobeItemOut:
        data = item.model_dump()
        photo = data.pop("photoDataUrl", None)
        now_iso = _utc_now_iso()
        data["userId"] = user_id
        data["updatedAt"] = data.get("updatedAt") or now_iso
        data["createdAt"] = data.get("createdAt") or now_iso

        self.items.update_one(
            {"userId": user_id, "id": item.id},
            {"$set": data},
            upsert=True,
        )

        if photo:
            self.photos.update_one(
                {"userId": user_id, "itemId": item.id},
                {"$set": {"userId": user_id, "itemId": item.id, "photoDataUrl": photo, "updatedAt": now_iso}},
                upsert=True,
            )
        else:
            self.photos.delete_one({"userId": user_id, "itemId": item.id})

        return WardrobeItemOut(**data, photoDataUrl=photo)

    def delete_item(self, user_id: str, item_id: str) -> bool:
        res = self.items.delete_one({"userId": user_id, "id": item_id})
        self.photos.delete_one({"userId": user_id, "itemId": item_id})
        return res.deleted_count > 0

    def get_photo(self, user_id: str, item_id: str) -> Optional[str]:
        item = self.items.find_one({"userId": user_id, "id": item_id}, {"_id": 0, "id": 1})
        if not item:
            return None
        photo_doc = self.photos.find_one({"userId": user_id, "itemId": item_id}, {"_id": 0})
        return photo_doc.get("photoDataUrl") if photo_doc else None

    def list_outfits(self, user_id: str) -> list[WardrobeOutfitOut]:
        docs = list(self.outfits.find({"userId": user_id}, {"_id": 0}))
        return [WardrobeOutfitOut(**doc) for doc in docs]

    def upsert_outfit(self, user_id: str, outfit: WardrobeOutfitIn) -> WardrobeOutfitOut:
        data = outfit.model_dump()
        now_iso = _utc_now_iso()
        data["userId"] = user_id
        data["updatedAt"] = data.get("updatedAt") or now_iso
        data["createdAt"] = data.get("createdAt") or now_iso

        self.outfits.update_one(
            {"userId": user_id, "id": outfit.id},
            {"$set": data},
            upsert=True,
        )
        return WardrobeOutfitOut(**data)

    def delete_outfit(self, user_id: str, outfit_id: str) -> bool:
        res = self.outfits.delete_one({"userId": user_id, "id": outfit_id})
        return res.deleted_count > 0

    def has_settings(self, user_id: str) -> bool:
        return self.settings.find_one({"userId": user_id}, {"_id": 1}) is not None

    def get_settings(self, user_id: str) -> WardrobeSettingsIn:
        doc = self.settings.find_one({"userId": user_id}, {"_id": 0, "userId": 0})
        return WardrobeSettingsIn(**doc) if doc else WardrobeSettingsIn()

    def upsert_settings(self, user_id: str, settings: WardrobeSettingsIn) -> WardrobeSettingsIn:
        doc = settings.model_dump()
        doc["userId"] = user_id
        doc["updatedAt"] = _utc_now_iso()
        self.settings.update_one(
            {"userId": user_id},
            {"$set": doc},
            upsert=True,
        )
        return settings

    def delete_account_data(self, user_id: str) -> None:
        # Repeating any step after an interruption is safe. Delete the marker last.
        self.users.update_one({"userId": user_id}, {"$set": {"status": "deleting"}})
        self.db.sync_records.delete_many({"userId": user_id})
        self.db.sync_photos.delete_many({"userId": user_id})
        self.backups.chunks.delete_many({"userId": user_id})
        self.photos.delete_many({"userId": user_id})
        self.outfits.delete_many({"userId": user_id})
        self.items.delete_many({"userId": user_id})
        self.settings.delete_many({"userId": user_id})
        self.users.delete_many({"userId": user_id})
