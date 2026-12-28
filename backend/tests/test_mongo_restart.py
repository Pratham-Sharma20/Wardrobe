"""Run with MONGOD_BINARY (disposable server) or TEST_MONGODB_URI (CI service)."""
from contextlib import contextmanager, ExitStack
import os
import shutil
from hashlib import sha256
from pathlib import Path
import socket
import subprocess
import sys
import time
from uuid import uuid4

import httpx
import pytest
from pymongo import MongoClient
from pymongo.errors import AutoReconnect

BACKEND = Path(__file__).resolve().parents[1]


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_until(check, process):
    deadline = time.monotonic() + 35
    while time.monotonic() < deadline:
        if process.poll() is not None:
            pytest.fail(f"Test server exited during startup (code {process.returncode})")
        try:
            if check():
                return
        except (AutoReconnect, httpx.TransportError):
            pass
        time.sleep(0.1)
    pytest.fail("Test server did not become ready")


@contextmanager
def disposable_mongo(binary, directory, port):
    process = subprocess.Popen(
        [binary, "--dbpath", str(directory), "--port", str(port), "--bind_ip", "127.0.0.1",
         "--logpath", str(directory / "server.log"), "--logappend"],
        stdout=subprocess.DEVNULL,
    )
    try:
        with MongoClient("127.0.0.1", port, serverSelectionTimeoutMS=500) as client:
            wait_until(lambda: client.admin.command("ping")["ok"], process)
            try:
                yield
            finally:
                try:
                    client.admin.command("shutdown", force=True)
                except AutoReconnect:
                    pass
                process.wait(timeout=25)
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()


@contextmanager
def api_process(env):
    port = free_port()
    process = subprocess.Popen(
        [sys.executable, "-B", "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1",
         "--port", str(port), "--log-level", "warning"],
        cwd=BACKEND, env=env,
    )
    try:
        with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=10, trust_env=False) as api:
            wait_until(lambda: api.get("/ready").status_code == 200, process)
            yield api
    finally:
        process.terminate()
        process.wait(timeout=15)


def test_mongo_restart_isolation_and_deletion(tmp_path):
    binary = os.getenv("MONGOD_BINARY")
    uri = os.getenv("TEST_MONGODB_URI")
    if not binary and not uri:
        pytest.skip("Set MONGOD_BINARY or TEST_MONGODB_URI for the Mongo integration test")

    db_name = "wardrobe_test_" + uuid4().hex
    with ExitStack() as stack:
        if binary:
            port = free_port()
            uri = f"mongodb://127.0.0.1:{port}"
            servers = stack.enter_context(ExitStack())
            live = tmp_path / "source"
            live.mkdir()
            servers.enter_context(disposable_mongo(binary, live, port))

        mongo = stack.enter_context(MongoClient(uri, serverSelectionTimeoutMS=3000))
        stack.callback(mongo.drop_database, db_name)
        db = mongo[db_name]
        env = {**os.environ, "MONGODB_URI": uri, "MONGODB_DB_NAME": db_name,
               "JWT_SECRET": uuid4().hex, "PYTHONDONTWRITEBYTECODE": "1"}
        credentials = {"email": "first@example.test", "password": "synthetic-password"}
        with api_process(env) as api:
            assert api.get("/health").json()["database"] == "mongodb"
            identity = api.post("/api/auth/register", json=credentials).raise_for_status().json()
            headers = {"Authorization": "Bearer " + identity["accessToken"]}
            other = api.post("/api/auth/register", json={**credentials, "email": "other@example.test"})
            other_headers = {"Authorization": "Bearer " + other.raise_for_status().json()["accessToken"]}
            item = {"id": "dress", "name": "Blue dress", "category": "one-piece", "color": "blue",
                    "wearCount": 4, "photoDataUrl": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAHUlEQVR4nGPQsmk3sWnHJBm0XNpNXNoxSYZBqQMA48E9gfNAq94AAAAASUVORK5CYII="}
            outfit = {"id": "look", "signature": "dress", "itemIds": ["dress"], "saved": True, "wearCount": 2}
            settings = {"neglectedDaysThreshold": 14, "colorPairs": []}
            paths = ["/api/items/dress", "/api/outfits", "/api/settings", "/api/items/dress/photo"]
            for path, value in zip([paths[0], "/api/outfits/look", paths[2]], [item, outfit, settings]):
                api.put(path, headers=headers, json=value).raise_for_status()
            snapshot = [api.get(path, headers=headers).raise_for_status().json() for path in paths]
            assert snapshot[0]["wearCount"] == 4 and snapshot[1][0]["saved"]
            assert snapshot[2] == settings and snapshot[3]["photo"] == item["photoDataUrl"]
            assert api.get(paths[0], headers=other_headers).status_code == 404
            assert api.get(paths[1], headers=other_headers).json() == []
            assert api.get(paths[2], headers=other_headers).json() != settings
            assert api.get(paths[3], headers=other_headers).status_code == 404

            uploaded = {"app": "ai-wardrobe", "version": 1, "exportedAt": "2026-12-01T00:00:00Z",
                        "items": [item], "outfits": [outfit], "settings": settings}
            api.put("/api/backup", headers=headers, json=uploaded).raise_for_status()

            photo = item["photoDataUrl"].encode()
            digest = sha256(photo).hexdigest()
            photo_path = f"/api/sync/photos/{digest}"
            for owner in [headers, other_headers]:
                api.put(photo_path, headers=owner, content=photo).raise_for_status()
            change = {"kind": "items", "id": "sync-dress", "device": uuid4().hex,
                      "mutation": uuid4().hex, "base": None,
                      "value": {"id": "sync-dress", "name": "Dress", "photoHash": digest}}
            rev = api.put("/api/sync/records", headers=headers, json=change).raise_for_status().json()["rev"]
            assert api.put("/api/sync/records", headers=headers, json=change).json()["rev"] == rev
            stale = {**change, "mutation": uuid4().hex, "value": None}
            assert api.put("/api/sync/records", headers=headers, json=stale).status_code == 409
            assert api.get("/api/sync/records?kind=items", headers=other_headers).json()["records"] == []
            oversized = {**change, "value": {**change["value"], "name": "a" * (128 * 1024)}}
            assert api.put("/api/sync/records", headers=headers, json=oversized).status_code == 413

            if binary:
                servers.close()
                assert api.get("/live").status_code == 200
                for path in ["/health", "/ready"]:
                    assert api.get(path).status_code == 503
                # A clean shutdown makes a consistent physical backup. Recover into
                # a new directory using only the archived database files.
                archive = shutil.make_archive(str(tmp_path / "cold-backup"), "zip", live)
                restored = tmp_path / "recovered"
                shutil.unpack_archive(archive, restored)
                servers.enter_context(disposable_mongo(binary, restored, port))
                assert api.get("/ready").status_code == 200

        with api_process(env) as api:
            assert api.post("/api/auth/login", json=credentials).raise_for_status().json()["userId"] == identity["userId"]
            assert [api.get(path, headers=headers).raise_for_status().json() for path in paths] == snapshot
            assert api.get("/api/backup", headers=headers).raise_for_status().json() == uploaded
            synced = api.get("/api/sync/records?kind=items&limit=1", headers=headers).json()["records"]
            assert len(synced) == 1 and synced[0]["rev"] == rev and synced[0]["value"] == change["value"]
            assert api.get(photo_path, headers=headers).raise_for_status().content == photo
            chunk = db.wardrobe_backup_chunks.find_one({"userId": identity["userId"]})
            db.wardrobe_backup_chunks.update_one({"_id": chunk["_id"]}, {"$set": {"data": b"changed"}})
            assert api.get("/api/backup", headers=headers).status_code == 503
            db.wardrobe_backup_chunks.update_one({"_id": chunk["_id"]}, {"$set": {"data": chunk["data"]}})
            for collection, keys in [
                ("users", ["email"]), ("users", ["userId"]), ("wardrobe_items", ["userId", "id"]),
                ("wardrobe_outfits", ["userId", "id"]), ("wardrobe_photos", ["userId", "itemId"]),
                ("wardrobe_settings", ["userId"]),
            ]:
                assert any(idx.get("unique") and list(idx["key"]) == keys for idx in db[collection].list_indexes())

            api.delete("/api/account", headers=headers).raise_for_status()
            assert api.get(photo_path, headers=headers).status_code == 401
            assert api.get(photo_path, headers=other_headers).raise_for_status().content == photo
            assert api.post("/api/auth/login", json=credentials).status_code == 401
            # Reusing the same email creates a distinct identity.
            new_user = api.post("/api/auth/register", json=credentials).raise_for_status().json()
            assert new_user["userId"] != identity["userId"]
            for path in paths:
                assert api.get(path, headers=headers).status_code == 401
            assert api.put(paths[0], headers=headers, json=item).status_code == 401
            assert api.post("/api/migrate", headers=headers, json={"items": [item]}).status_code == 401
            for collection in db.list_collection_names():
                assert db[collection].count_documents({"userId": identity["userId"]}) == 0
            assert api.get("/api/items", headers=other_headers).status_code == 200

            # Simulate a process stopping mid-deletion, after the durable marker.
            uid = new_user["userId"]
            db.users.update_one({"userId": uid}, {"$set": {"status": "deleting"}})
            db.wardrobe_items.insert_one({"id": "interrupted", "userId": uid})
            pending_headers = {"Authorization": "Bearer " + new_user["accessToken"]}
            assert api.get("/api/items", headers=pending_headers).status_code == 401
        with api_process(env) as api:
            assert api.get("/api/items", headers=pending_headers).status_code == 401
            assert db.users.count_documents({"userId": uid}) == 0
            assert db.wardrobe_items.count_documents({"userId": uid}) == 0
