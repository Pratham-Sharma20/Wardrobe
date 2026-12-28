import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.store import InMemoryWardrobeStore, MongoWardrobeStore

TEST_SECRET = "test-mongodb-jwt-secret-that-is-at-least-32-bytes"


@pytest.fixture()
def client(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", TEST_SECRET)
    store = InMemoryWardrobeStore()
    app = create_app(test_store=store)
    with TestClient(app) as c:
        yield c, store


def auth_headers(client, email: str = "user@example.com") -> dict[str, str]:
    reg = client.post("/api/auth/register", json={"email": email, "password": "test-password"})
    assert reg.status_code == 200
    return {"Authorization": "Bearer " + reg.json()["accessToken"]}


def test_mongo_store_class_is_importable():
    assert MongoWardrobeStore is not None


def test_health_and_security_headers_middleware(client):
    c, _ = client
    res = c.get("/health")
    assert res.status_code == 200
    assert res.json()["database"] == "memory"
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
    c, store = client
    user_a = auth_headers(c, "a@example.com")
    user_b = auth_headers(c, "b@example.com")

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
    assert res.json()["userId"] == store.get_user_by_email("a@example.com").userId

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
    user_a = auth_headers(c)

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
    user_a = auth_headers(c)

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

    legacy = c.get("/api/backup", headers=user_a).raise_for_status().json()
    assert legacy["items"][0]["photoDataUrl"] == backup["items"][0]["photoDataUrl"]
    assert legacy["outfits"][0]["itemIds"] == ["m1", "m2"]
    assert legacy["settings"]["neglectedDaysThreshold"] == 21
    assert "userId" not in legacy["items"][0]
    del_res = c.delete("/api/account", headers=user_a)
    assert del_res.status_code == 200
    assert c.get("/api/items", headers=user_a).status_code == 401
    assert c.put("/api/items/m1", json=backup["items"][0], headers=user_a).status_code == 401
    assert c.post("/api/migrate", json=backup, headers=user_a).status_code == 401
    assert c.delete("/api/account", headers=user_a).status_code == 401
    assert del_res.json()["userId"] in store.deleted_user_ids


@pytest.mark.parametrize("variable", ["MONGODB_URI", "JWT_SECRET"])
def test_missing_required_configuration_stops_startup(monkeypatch, variable):
    monkeypatch.setenv("MONGODB_URI", "mongodb://127.0.0.1:27017")
    monkeypatch.setenv("JWT_SECRET", TEST_SECRET)
    monkeypatch.delenv(variable)
    with pytest.raises(RuntimeError, match=variable), TestClient(create_app()):
        pass


def test_write_overlapping_account_deletion_cannot_leave_new_records(client, monkeypatch):
    api, store = client
    headers = auth_headers(api)
    original = store.upsert_item

    def delete_before_write(user_id, item):
        store.delete_account_data(user_id)
        return original(user_id, item)

    monkeypatch.setattr(store, "upsert_item", delete_before_write)
    item = {"id": "dress", "name": "Dress", "category": "one-piece", "color": "blue"}
    assert api.put("/api/items/dress", headers=headers, json=item).status_code == 401
    assert store.list_items(store.deleted_user_ids[0]) == []

def test_snapshot_contract_is_lossless_and_user_scoped(client):
    api, _ = client
    a = auth_headers(api, "snapshot-a@example.test")
    b = auth_headers(api, "snapshot-b@example.test")
    data = {
        "app": "ai-wardrobe", "version": 1, "exportedAt": "2026-11-01T00:00:00Z",
        "items": [{"id": "a", "name": "Dress", "customNote": "preserve this", "price": None}],
        "outfits": [], "settings": {"id": "user-settings", "colorPairs": []},
    }
    assert api.put("/api/backup", headers=a, json=data).json()["verified"]
    assert api.get("/api/backup", headers=b).status_code == 404
    for invalid in [{**data, "version": 2}, {**data, "items": data["items"] * 2},
                    {**data, "settings": {"neglectedDaysThreshold": 0}}]:
        assert api.put("/api/backup", headers=a, json=invalid).status_code == 422
    assert api.get("/api/backup", headers=a).json() == data
    empty = {**data, "items": []}
    assert api.put("/api/backup", headers=a, json=empty).status_code == 200
    assert api.get("/api/backup", headers=a).json() == empty
