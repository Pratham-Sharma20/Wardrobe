from pymongo import ASCENDING, MongoClient
from pymongo.database import Database


def create_mongo_client(uri: str) -> MongoClient:
    return MongoClient(uri, serverSelectionTimeoutMS=5000)


def ensure_mongo_indexes(db: Database) -> None:
    """Creates user-scoped unique indexes across all MongoDB collections."""
    db["users"].create_index([("email", ASCENDING)], unique=True)
    db["users"].create_index([("userId", ASCENDING)], unique=True)

    db["wardrobe_items"].create_index(
        [("userId", ASCENDING), ("id", ASCENDING)],
        unique=True,
    )
    db["wardrobe_outfits"].create_index(
        [("userId", ASCENDING), ("id", ASCENDING)],
        unique=True,
    )
    db["wardrobe_photos"].create_index(
        [("userId", ASCENDING), ("itemId", ASCENDING)],
        unique=True,
    )
    db["wardrobe_settings"].create_index(
        [("userId", ASCENDING)],
        unique=True,
    )
