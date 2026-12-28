"""Account-scoped revisioned records and immutable photo content for ongoing sync."""
from hashlib import sha256
import re
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pymongo.errors import DuplicateKeyError
from pydantic import BaseModel, ValidationError
from starlette.concurrency import run_in_threadpool

from .backups import SnapshotItem, SnapshotOutfit
from .models import WardrobeSettingsIn
from .middlewares import get_current_user, get_writing_user
from .store import get_store

Kind = Literal["items", "outfits", "settings"]
router = APIRouter(prefix="/api/sync", tags=["sync"])
PHOTO_LIMIT = 8 * 1024 * 1024
RECORD_LIMIT = 128 * 1024


class Change(BaseModel):
    device: UUID
    mutation: UUID
    base: str | None
    kind: Kind
    id: str
    value: dict | None


async def limited_body(request, limit):
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > limit:
            raise HTTPException(413, "Sync upload exceeds the size limit.")
        data.extend(chunk)
    return bytes(data)


def database(store=Depends(get_store)):
    if store.backend_name != "mongodb":
        raise HTTPException(503, "Sync requires MongoDB.")
    return store.db


@router.get("/records")
def records(kind: Kind, after: str = "", limit: int = Query(50, ge=1, le=100),
            user=Depends(get_current_user), db=Depends(database)):
    rows = list(db.sync_records.find(
        {"userId": user.user_id, "kind": kind, "id": {"$gt": after}}, {"_id": 0, "userId": 0}
    ).sort("id", 1).limit(limit + 1))
    return {"records": rows[:limit], "next": rows[limit - 1]["id"] if len(rows) > limit else None}


def write_record(change, uid, db):
    if not change.id.strip() or len(change.id) > 1024:
        raise HTTPException(422, "Invalid record ID.")
    value = change.value
    if change.kind == "settings" and (change.id != "user-settings" or value is None):
        raise HTTPException(422, "Invalid settings record.")
    if value is not None:
        if value.get("id") != change.id or "photoDataUrl" in value:
            raise HTTPException(422, "Invalid sync record.")
        schema = {"items": SnapshotItem, "outfits": SnapshotOutfit, "settings": WardrobeSettingsIn}[change.kind]
        try:
            schema.model_validate(value)
        except ValidationError:
            raise HTTPException(422, "Invalid wardrobe fields.") from None
        digest = value.get("photoHash")
        if digest is not None and (not isinstance(digest, str) or not re.fullmatch("[0-9a-f]{64}", digest)
                                   or db.sync_photos.find_one({"userId": uid, "digest": digest}, {"_id": 1}) is None):
            raise HTTPException(409, "Upload the complete photo before publishing its item.")
    key = {"userId": uid, "kind": change.kind, "id": change.id}
    rev = uuid4().hex
    device = str(change.device)
    ack = {"mutation": str(change.mutation), "rev": rev}
    try:
        updated = db.sync_records.update_one(
            {**key, "rev": change.base},
            {"$set": {"rev": rev, "value": value, "acks." + device: ack}},
            upsert=change.base is None,
        )
    except DuplicateKeyError:
        updated = None
    if updated is None or not (updated.matched_count or updated.upserted_id):
        current = db.sync_records.find_one(key, {"acks": 1})
        previous = (current or {}).get("acks", {}).get(device, {})
        if previous.get("mutation") == ack["mutation"]:
            return {"rev": previous["rev"]}
        raise HTTPException(409, "The record changed on another device.")
    return {"rev": rev}


@router.put("/records")
async def put_record(request: Request, user=Depends(get_writing_user, scope="function"), db=Depends(database)):
    raw = await limited_body(request, RECORD_LIMIT)
    try:
        change = Change.model_validate_json(raw)
    except ValidationError:
        raise HTTPException(422, "Invalid sync change.") from None
    return await run_in_threadpool(write_record, change, user.user_id, db)


@router.put("/photos/{digest}")
async def upload_photo(digest: str, request: Request, user=Depends(get_writing_user, scope="function"), db=Depends(database)):
    data = await limited_body(request, PHOTO_LIMIT)
    if sha256(data).hexdigest() != digest or not re.fullmatch(rb"data:image/[\w.+-]+;base64,[A-Za-z0-9+/]+=*", data):
        raise HTTPException(422, "Incomplete or invalid photo upload.")
    key = {"userId": user.user_id, "digest": digest}
    try:
        await run_in_threadpool(db.sync_photos.update_one, key, {"$setOnInsert": {"data": data}}, upsert=True)
    except DuplicateKeyError:
        pass  # An identical immutable photo was just published.
    return {"digest": digest}


@router.get("/photos/{digest}")
def photo(digest: str, user=Depends(get_current_user), db=Depends(database)):
    row = db.sync_photos.find_one({"userId": user.user_id, "digest": digest})
    if row is None:
        raise HTTPException(404, "Photo unavailable.")
    return Response(row["data"], media_type="text/plain", headers={"Cache-Control": "no-store"})
