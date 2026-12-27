import pytest
from fastapi.testclient import TestClient

from app.main import create_app, get_store
from app.middlewares import create_access_token
from app.store import InMemoryWardrobeStore, MongoWardrobeStore

TEST_SECRET = "test-mongodb-jwt-secret-that-is-at-least-32-bytes"


@pytest.fixture()
def client(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", TEST_SECRET)
    store = InMemoryWardrobeStore()
    app = create_app()
    app.dependency_overrides[get_store] = lambda: store
    with TestClient(app) as c:
        yield c, store


def auth_headers(user_id: str, email: str = "user@example.com") -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user_id, email)}"}


def test_mongo_store_class_is_importable():
    assert MongoWardrobeStore is not None


def test_health_and_security_headers_middleware(client):
    c, _ = client
    res = c.get("/health")
    assert res.status_code == 200
    assert res.json()["database"] == "mongodb"
    assert res.headers["X-Content-Type-Options"] == "nosniff"
    assert res.headers["X-Frame-Options"] == "DENY"


def test_unauthenticated_requests_are_rejected(client):
    c, _ = client
    assert c.get("/api/items").status_code == 401
    assert c.post("/api/recommendations", json={}).status_code == 401
    assert c.delete("/api/account").status_code == 401


def test_register_and_login_flow(client):
    c, _ = client
    reg = c.post(
        "/api/auth/register",
        json={"email": "priya@example.com", "password": "strong-password-123"},
    )
    assert reg.status_code == 200
    reg_body = reg.json()
    assert reg_body["email"] == "priya@example.com"
    assert reg_body["accessToken"]

    # Duplicate email rejected
    dup = c.post(
        "/api/auth/register",
        json={"email": "priya@example.com", "password": "strong-password-123"},
    )
    assert dup.status_code == 409

    # Login succeeds with valid password and fails with wrong password
    bad = c.post(
        "/api/auth/login",
        json={"email": "priya@example.com", "password": "wrong"},
    )
    assert bad.status_code == 401

    ok = c.post(
        "/api/auth/login",
        json={"email": "priya@example.com", "password": "strong-password-123"},
    )
    assert ok.status_code == 200
    assert ok.json()["userId"] == reg_body["userId"]


def test_user_cannot_read_or_delete_another_users_data(client):
    c, _ = client
    user_a = auth_headers("user-a-id", "a@example.com")
    user_b = auth_headers("user-b-id", "b@example.com")

    item_payload = {
        "id": "item-1",
        "name": "Silk Kurta",
        "category": "kurta",
        "color": "ivory",
        "photoDataUrl": "data:image/webp;base64,AAAA",
        "tags": ["festive"],
    }
    res = c.put("/api/items/item-1", json=item_payload, headers=user_a)
    assert res.status_code == 200
    assert res.json()["userId"] == "user-a-id"

    assert c.get("/api/items", headers=user_b).json() == []
    assert c.get("/api/items/item-1", headers=user_b).status_code == 404
    assert c.get("/api/items/item-1/photo", headers=user_b).status_code == 404
    assert c.delete("/api/items/item-1", headers=user_b).status_code == 404

    assert c.get("/api/items/item-1", headers=user_a).status_code == 200
    photo_res = c.get("/api/items/item-1/photo", headers=user_a)
    assert photo_res.status_code == 200
    assert photo_res.json()["photo"] == "data:image/webp;base64,AAAA"


def test_authenticated_recommendations_exclude_archived_and_laundry(client):
    c, _ = client
    user_a = auth_headers("user-a-id")

    c.put(
        "/api/items/k1",
        json={"id": "k1", "name": "Kurta", "category": "kurta", "color": "ivory"},
        headers=user_a,
    )
    c.put(
        "/api/items/b1",
        json={"id": "b1", "name": "Palazzo", "category": "traditional-bottom", "color": "navy"},
        headers=user_a,
    )
    c.put(
        "/api/items/b2",
        json={
            "id": "b2",
            "name": "Laundry Pant",
            "category": "bottom",
            "color": "black",
            "inLaundry": True,
        },
        headers=user_a,
    )

    rec = c.post("/api/recommendations", json={"occasion": "any"}, headers=user_a)
    assert rec.status_code == 200
    body = rec.json()
    assert body["status"] == "ok"
    assert len(body["outfits"]) == 1
    assert body["outfits"][0]["outfitType"] == "Kurta"
    assert "b2" not in body["outfits"][0]["itemIds"]


def test_migrate_local_backup_and_delete_account(client):
    c, store = client
    user_a = auth_headers("user-a-id")

    backup = {
        "app": "ai-wardrobe",
        "version": 1,
        "items": [
            {
                "id": "m1",
                "name": "Saree",
                "category": "saree",
                "color": "maroon",
                "photoDataUrl": "data:image/webp;base64,BBBB",
            },
            {
                "id": "m2",
                "name": "Blouse",
                "category": "blouse",
                "color": "gold",
            },
        ],
        "outfits": [
            {
                "id": "o1",
                "signature": "m1|m2",
                "itemIds": ["m1", "m2"],
                "saved": True,
                "feedback": "like",
            }
        ],
        "settings": {"neglectedDaysThreshold": 21, "colorPairs": []},
    }

    mig = c.post("/api/migrate", json=backup, headers=user_a)
    assert mig.status_code == 200
    assert mig.json() == {
        "verified": True,
        "itemsImported": 2,
        "outfitsImported": 1,
        "photosImported": 1,
    }

    assert len(c.get("/api/items", headers=user_a).json()) == 2
    assert len(c.get("/api/outfits", headers=user_a).json()) == 1
    assert c.get("/api/settings", headers=user_a).json()["neglectedDaysThreshold"] == 21

    del_res = c.delete("/api/account", headers=user_a)
    assert del_res.status_code == 200
    assert c.get("/api/items", headers=user_a).json() == []
    assert c.get("/api/outfits", headers=user_a).json() == []
    assert "user-a-id" in store.deleted_user_ids
