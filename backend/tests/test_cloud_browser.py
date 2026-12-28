"""Exercise the actual browser, API and Mongo publication boundary together."""
from contextlib import ExitStack
import os
import subprocess
from uuid import uuid4

import pytest
from pymongo import MongoClient
from test_mongo_restart import BACKEND, api_process, disposable_mongo, free_port


@pytest.mark.skipif(os.getenv("RUN_CLOUD_BROWSER") != "1", reason="Set RUN_CLOUD_BROWSER=1 for Playwright")
def test_cloud_browser_recovery(tmp_path):
    with ExitStack() as stack:
        uri = os.getenv("TEST_MONGODB_URI")
        if binary := os.getenv("MONGOD_BINARY"):
            port = free_port()
            stack.enter_context(disposable_mongo(binary, tmp_path, port))
            uri = f"mongodb://127.0.0.1:{port}"
        assert uri, "Set MONGOD_BINARY or TEST_MONGODB_URI"
        mongo = stack.enter_context(MongoClient(uri))
        name = "wardrobe_browser_" + uuid4().hex
        db = mongo[name]
        stack.callback(mongo.drop_database, name)
        # Only this test database rejects the third chunk. The first two writes
        # in the ordered insert have run when Mongo reports the failure.
        db.create_collection("wardrobe_backup_chunks", validator={"part": {"$lt": 2}})
        env = {**os.environ, "MONGODB_URI": uri, "MONGODB_DB_NAME": name,
               "JWT_SECRET": uuid4().hex, "CORS_ORIGINS": "http://127.0.0.1:4178"}
        api = stack.enter_context(api_process(env))
        subprocess.run(
            ["node", "node_modules/@playwright/test/cli.js", "test", "cloud-backup.spec.js", "--project=keyboard"],
            cwd=BACKEND.parent, env={**env, "VITE_WARDROBE_API_URL": str(api.base_url)}, check=True,
        )
        assert db.wardrobe_backup_chunks.count_documents({}) == 0
