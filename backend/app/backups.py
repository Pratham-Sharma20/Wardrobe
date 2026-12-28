"""Version 1 cloud snapshots preserve the browser export, including optional fields."""
import json
import logging
from datetime import datetime, timezone
from hashlib import sha256
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator
from pymongo.errors import PyMongoError, OperationFailure
from typing import Literal

from .models import WardrobeItemIn, WardrobeOutfitIn, WardrobeSettingsIn

CHUNK_BYTES = 1024 * 1024


class SnapshotItem(WardrobeItemIn):
    model_config = ConfigDict(extra="allow", strict=True)
    # Older local closets may omit these display fields.
    category: str | None = None
    color: str | None = None
    photoDataUrl: str | None = Field(default=None, pattern=r"^data:image/[a-zA-Z0-9.+-]+;base64,[a-zA-Z0-9+/]+=*$")


class SnapshotOutfit(WardrobeOutfitIn):
    model_config = ConfigDict(extra="allow", strict=True)
    itemIds: list[str] = Field(min_length=1)


class Snapshot(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    app: Literal["ai-wardrobe"]
    version: Literal[1]
    exportedAt: str
    items: list[dict]
    outfits: list[dict]
    settings: dict

    @model_validator(mode="after")
    def validate_records(self):
        # Validate without projecting away extra keys or filling absent fields.
        for rows, schema in [(self.items, SnapshotItem), (self.outfits, SnapshotOutfit)]:
            ids = set()
            for row in rows:
                # Local v1 exports may explicitly null optional properties.
                record = schema.model_validate({key: val for key, val in row.items() if val is not None})
                for key in ("createdAt", "updatedAt", "lastWornAt"):
                    if row.get(key) is not None:
                        datetime.fromisoformat(row[key])
                if not record.id.strip() or record.id in ids:
                    raise ValueError("Blank or duplicate record ID")
                ids.add(record.id)
                if isinstance(record, SnapshotItem):
                    if not record.name.strip() or not all(value.strip() for values in
                            (record.tags, record.comfort, record.seasons, record.occasions) for value in values):
                        raise ValueError("Blank item name or tag")
                elif not record.signature.strip() or not all(key.strip() for key in record.itemIds) or len(set(record.itemIds)) != len(record.itemIds):
                    raise ValueError("Invalid outfit signature or item IDs")
        settings = WardrobeSettingsIn.model_validate(self.settings, strict=True)
        if any(not pair.a.strip() or not pair.b.strip() for pair in settings.colorPairs):
            raise ValueError("Blank color name")
        return self

    def encode(self):
        return json.dumps(self.model_dump(), sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def legacy_export(store, user_id):
    """Offer records from earlier migrations until the first snapshot is published."""
    items = store.list_items(user_id)
    outfits = store.list_outfits(user_id)
    if not items and not outfits and not store.has_settings(user_id):
        return None
    return {
        "app": "ai-wardrobe", "version": 1, "exportedAt": datetime.now(timezone.utc).isoformat(),
        "items": [item.model_dump(exclude={"userId"}) for item in items],
        "outfits": [outfit.model_dump(exclude={"userId"}) for outfit in outfits],
        "settings": store.get_settings(user_id).model_dump(),
    }


def backup_unavailable():
    return HTTPException(503, "Could not verify the stored cloud backup. Please retry.")


class MongoBackups:
    def __init__(self, db):
        self.users = db["users"]
        self.chunks = db["wardrobe_backup_chunks"]

    def head(self, user_id):
        account = self.users.find_one({"userId": user_id}, {"backup": 1})
        if account is None:
            raise HTTPException(401, "Account is no longer active.")
        return account.get("backup")

    def read_chunks(self, user_id, generation):
        rows = self.chunks.find({"userId": user_id, "generation": generation}, {"data": 1}).sort("part", 1)
        return b"".join(row["data"] for row in rows)

    def load(self, user_id):
        for _ in range(3):
            head = self.head(user_id)
            if head is None:
                return None
            data = self.read_chunks(user_id, head["generation"])
            if sha256(data).hexdigest() == head["digest"]:
                return json.loads(data)
            # A reader can straddle publication and retirement of the old chunks.
            if self.head(user_id) == head:
                break
        raise backup_unavailable()

    def save(self, user_id, snapshot):
        data = snapshot.encode()
        digest = sha256(data).hexdigest()
        generation = uuid4().hex
        stage = {"userId": user_id, "generation": generation}
        # Claim the publication slot before reclaiming old generations. Only a
        # writer that still owns the slot can make its staged chunks visible.
        existing = self.chunks.distinct("generation", {"userId": user_id})
        account = self.users.find_one_and_update(
            {"userId": user_id, "status": {"$ne": "deleting"}},
            {"$set": {"backupUpload": generation}}, projection={"backup": 1},
        )
        if account is None:
            raise HTTPException(401, "Account is no longer active.")
        previous = account.get("backup")
        obsolete = [key for key in existing if not previous or key != previous["generation"]]
        try:
            if obsolete:
                self.chunks.delete_many({"userId": user_id, "generation": {"$in": obsolete}})
            self.chunks.insert_many([
                {**stage, "part": offset // CHUNK_BYTES, "data": data[offset:offset + CHUNK_BYTES]}
                for offset in range(0, len(data), CHUNK_BYTES)
            ])
            if self.read_chunks(user_id, generation) != data:
                raise backup_unavailable()
        except PyMongoError:
            self.chunks.delete_many(stage)
            raise backup_unavailable() from None
        except HTTPException:
            self.chunks.delete_many(stage)
            raise

        # One conditional document update publishes the entire verified generation.
        # A transport error here has an unknown outcome. Retain its chunks for readers.
        try:
            result = self.users.update_one(
                {"userId": user_id, "status": {"$ne": "deleting"}, "backupUpload": generation},
                {"$set": {"backup": {"generation": generation, "digest": digest}}, "$unset": {"backupUpload": ""}},
            )
        except OperationFailure as error:
            if error.code == 121:  # MongoDB rejected the document before publication.
                self.chunks.delete_many(stage)
                raise backup_unavailable() from error
            raise
        if not result.modified_count:
            self.chunks.delete_many(stage)
            raise HTTPException(409, "The cloud backup changed during upload. Review and retry.")
        if previous:
            try:
                self.chunks.delete_many({"userId": user_id, "generation": previous["generation"]})
            except PyMongoError:
                # Publication succeeded. Account deletion also purges retired chunks.
                logging.getLogger(__name__).warning("Could not remove retired backup chunks.")
