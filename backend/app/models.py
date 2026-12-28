from typing import Literal, Optional
from pydantic import BaseModel, Field
from .palette import PALETTE


class ColorPair(BaseModel):
    a: str
    b: str
    rating: Literal["great", "good", "clash"]


class UserRegisterIn(BaseModel):
    email: str = Field(..., min_length=3)
    password: str = Field(..., min_length=6)


class UserLoginIn(BaseModel):
    email: str = Field(..., min_length=3)
    password: str = Field(..., min_length=1)


class UserRecord(BaseModel):
    userId: str
    email: str
    passwordHash: str
    createdAt: str


class AuthTokenOut(BaseModel):
    accessToken: str
    tokenType: str = "bearer"
    userId: str
    email: str


class WardrobeItemIn(BaseModel):
    id: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1)
    category: str
    color: str
    seasons: list[str] = Field(default_factory=list)
    occasions: list[str] = Field(default_factory=list)
    fabric: str = ""
    price: Optional[float] = Field(default=None, ge=0)
    inLaundry: bool = False
    archived: bool = False
    comfort: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    wearCount: int = Field(default=0, ge=0)
    lastWornAt: Optional[str] = None
    photoDataUrl: Optional[str] = None
    createdAt: Optional[str] = None
    updatedAt: Optional[str] = None


class WardrobeItemOut(WardrobeItemIn):
    userId: str


class WardrobeOutfitIn(BaseModel):
    id: str = Field(..., min_length=1)
    signature: str
    itemIds: list[str] = Field(default_factory=list)
    saved: bool = False
    feedback: Optional[Literal["like", "dislike"]] = None
    wearCount: int = Field(default=0, ge=0)
    lastWornAt: Optional[str] = None
    createdAt: Optional[str] = None
    updatedAt: Optional[str] = None


class WardrobeOutfitOut(WardrobeOutfitIn):
    userId: str


class WardrobeSettingsIn(BaseModel):
    neglectedDaysThreshold: int = Field(default=30, ge=1, le=365)
    colorPairs: list[ColorPair] = Field(default_factory=lambda: [ColorPair(**pair) for pair in PALETTE["pairs"]])


class BackupMigrationPayload(BaseModel):
    app: Optional[str] = "ai-wardrobe"
    version: int = 1
    exportedAt: Optional[str] = None
    items: list[WardrobeItemIn] = Field(default_factory=list)
    outfits: list[WardrobeOutfitIn] = Field(default_factory=list)
    settings: Optional[WardrobeSettingsIn] = None


class MigrationResult(BaseModel):
    verified: bool
    itemsImported: int
    outfitsImported: int
    photosImported: int


class RecommendationRequest(BaseModel):
    seed: int = Field(default=0, ge=0, le=2147483647)
    occasion: str = "any"
    season: str = "any"
    weather: str = "any"
    comfort: list[str] = Field(default_factory=list)
    limit: int = Field(default=5, ge=1, le=10)
