import os

os.environ.setdefault("JWT_SECRET", "test-secret-for-ai-tests")

from fastapi.testclient import TestClient

from app import ai as ai_module
from app.main import create_app
from app.store import InMemoryWardrobeStore

SAMPLE_PNG_URL = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+k9ioAAAAASUVORK5CYII="
)


def _client():
    app = create_app(test_store=InMemoryWardrobeStore())
    return TestClient(app)


def test_analyze_item_returns_sanitized_ai_tags(monkeypatch):
    def fake_gemini(**kwargs):
        return {
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {
                                "text": (
                                    '{"name": "Indigo Denim Jacket", "category": "layer", '
                                    '"color": "denim", "fabric": "Denim", '
                                    '"seasons": ["autumn", "spring", "invalid"], '
                                    '"occasions": ["casual", "travel"], '
                                    '"comfort": ["loose-fit"], '
                                    '"tags": ["denim", "layering", "Everyday"], '
                                    '"aiSummary": "Classic indigo denim jacket for cool days."}'
                                )
                            }
                        ]
                    }
                }
            ]
        }

    monkeypatch.setattr(ai_module, "call_gemini_generate", fake_gemini)
    with _client() as client:
        res = client.post("/api/ai/analyze-item", json={"photoDataUrl": SAMPLE_PNG_URL})
        assert res.status_code == 200
        body = res.json()
        assert body["name"] == "Indigo Denim Jacket"
        assert body["category"] == "layer"
        assert body["color"] == "denim"
        assert body["seasons"] == ["autumn", "spring"]
        assert body["occasions"] == ["casual", "travel"]
        assert "everyday" in body["tags"]


def test_analyze_item_rejects_invalid_data_url():
    with _client() as client:
        res = client.post("/api/ai/analyze-item", json={"photoDataUrl": "not-a-valid-image-url-string"})
        assert res.status_code == 422


def test_pair_outfits_validates_two_or_more_items_and_filters_ids(monkeypatch):
    def fake_gemini(**kwargs):
        return {
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {
                                "text": (
                                    '{"outfits": ['
                                    '{"title": "Crisp Weekend", "outfitType": "Separates", '
                                    '"itemIds": ["item-1", "item-2", "nonexistent"], "score": 92, '
                                    '"reasons": ["Navy and ivory contrast cleanly"], '
                                    '"stylingNotes": "Tuck the tee into the trousers."},'
                                    '{"title": "Too Short", "outfitType": "Separates", '
                                    '"itemIds": ["item-1"], "score": 50, "reasons": ["Single item"], "stylingNotes": ""}'
                                    "]}"
                                )
                            }
                        ]
                    }
                }
            ]
        }

    monkeypatch.setattr(ai_module, "call_gemini_generate", fake_gemini)
    with _client() as client:
        res = client.post(
            "/api/ai/pair-outfits",
            json={
                "items": [
                    {"id": "item-1", "name": "Ivory Tee", "category": "top", "color": "ivory", "photoDataUrl": SAMPLE_PNG_URL},
                    {"id": "item-2", "name": "Navy Chinos", "category": "bottom", "color": "navy", "photoDataUrl": SAMPLE_PNG_URL},
                ],
                "limit": 5,
            },
        )
        assert res.status_code == 200
        outfits = res.json()["outfits"]
        assert len(outfits) == 1
        assert outfits[0]["itemIds"] == ["item-1", "item-2"]
        assert outfits[0]["source"] == "ai"


def test_generate_outfit_image_returns_data_url(monkeypatch):
    def fake_gemini(**kwargs):
        return {
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {"inlineData": {"mimeType": "image/png", "data": "iVBORw0KGgo="}}
                        ]
                    }
                }
            ]
        }

    monkeypatch.setattr(ai_module, "call_gemini_generate", fake_gemini)
    with _client() as client:
        res = client.post(
            "/api/ai/generate-outfit-image",
            json={
                "title": "Crisp Weekend",
                "items": [
                    {"id": "item-1", "name": "Ivory Tee", "category": "top", "color": "ivory", "photoDataUrl": SAMPLE_PNG_URL},
                    {"id": "item-2", "name": "Navy Chinos", "category": "bottom", "color": "navy", "photoDataUrl": SAMPLE_PNG_URL},
                ],
            },
        )
        assert res.status_code == 200
        assert res.json()["imageDataUrl"].startswith("data:image/png;base64,")
