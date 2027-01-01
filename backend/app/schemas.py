from datetime import date, datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator


class UserCreate(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=160)
    username: str = Field(min_length=3, max_length=24, pattern=r"^[A-Za-z0-9_]+$")
    password: str = Field(min_length=12, max_length=128)

    @field_validator("username", mode="before")
    @classmethod
    def normalize_username(cls, value: Any) -> Any:
        return value.strip().lower() if isinstance(value, str) else value


class UserPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    email: EmailStr
    full_name: str
    username: str | None = None
    bio: str | None = None
    account_status: str = "active"
    suspended_until: datetime | None = None
    is_private: bool = False
    role: str
    is_active: bool
    is_verified: bool
    legacy_badge_verified: bool = False
    profile_complete: bool = True
    identity_status: str = "not_submitted"
    badge_verified: bool = False
    phone_number: str | None = None
    phone_verified: bool = False
    has_profile_picture: bool = False
    created_at: datetime
    updated_at: datetime | None = None


class ProfileUpdate(BaseModel):
    full_name: str = Field(min_length=2, max_length=160)
    phone_number: str | None = Field(default=None, max_length=16)
    bio: str | None = Field(default=None, max_length=240)

    @field_validator("full_name", mode="before")
    @classmethod
    def clean_full_name(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value

    @field_validator("phone_number", mode="before")
    @classmethod
    def clean_phone_number(cls, value: Any) -> Any:
        if isinstance(value, str):
            value = value.strip()
            return value or None
        return value

    @field_validator("bio", mode="before")
    @classmethod
    def clean_profile_bio(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class UsernameUpdate(BaseModel):
    username: str = Field(min_length=3, max_length=24, pattern=r"^[A-Za-z0-9_]+$")

    @field_validator("username", mode="before")
    @classmethod
    def normalize_username(cls, value: Any) -> Any:
        return value.strip().lower() if isinstance(value, str) else value


class UserBioUpdate(BaseModel):
    bio: str = Field(default="", max_length=240)

    @field_validator("bio", mode="before")
    @classmethod
    def trim_bio(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class PrivacyUpdate(BaseModel):
    is_private: bool


class SocialSettingsUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    allow_comments: bool | None = None
    allow_messages: bool | None = None
    allow_downloads: bool | None = None


class SocialCommentCreate(BaseModel):
    body: str = Field(min_length=1, max_length=1200)
    parent_id: int | None = Field(default=None, gt=0)

    @field_validator("body", mode="before")
    @classmethod
    def clean_body(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class SocialReportCreate(BaseModel):
    post_id: int | None = Field(default=None, gt=0)
    reported_username: str | None = Field(default=None, min_length=3, max_length=24)
    reason: str = Field(pattern=r"^(harassment|hate|nudity|spam|copyright|privacy|other)$")
    details: str | None = Field(default=None, max_length=1000)

    @field_validator("reported_username", mode="before")
    @classmethod
    def normalize_report_username(cls, value: Any) -> Any:
        return value.strip().lower() if isinstance(value, str) else value


class SocialMessageCreate(BaseModel):
    body: str = Field(min_length=1, max_length=4000)

    @field_validator("body", mode="before")
    @classmethod
    def clean_message(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class SocialAdminFollowUpdate(BaseModel):
    follower_id: int = Field(gt=0)
    followed_id: int = Field(gt=0)
    status: Literal["active", "pending", "removed"]


class SocialImpersonationCreate(BaseModel):
    target_user_id: int = Field(gt=0)


class SocialModerationActionCreate(BaseModel):
    user_id: int = Field(gt=0)
    report_id: int | None = Field(default=None, gt=0)
    action: str = Field(pattern=r"^(warn|suspend|close|restore)$")
    reason: str = Field(min_length=10, max_length=1000)
    suspension_hours: int | None = Field(default=None, ge=1, le=24 * 90)

    @field_validator("reason", mode="before")
    @classmethod
    def clean_reason(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class SocialModerationAppealCreate(BaseModel):
    message: str = Field(min_length=20, max_length=2000)

    @field_validator("message", mode="before")
    @classmethod
    def clean_appeal(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class SocialAppealReview(BaseModel):
    status: str = Field(pattern=r"^(accepted|rejected)$")
    reviewer_note: str = Field(min_length=10, max_length=1000)

    @field_validator("reviewer_note", mode="before")
    @classmethod
    def clean_reviewer_note(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class AuthResponse(BaseModel):
    access_token: str | None
    token_type: str = "bearer"
    user: UserPublic
    verification_required: bool = False


class RefreshResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserPublic


class LocationCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    country_code: str = Field(default="KE", min_length=2, max_length=2)
    county: str | None = Field(default=None, max_length=100)
    sub_county: str | None = Field(default=None, max_length=120)
    locality: str | None = Field(default=None, max_length=160)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)

    @field_validator("country_code")
    @classmethod
    def country_code_upper(cls, value: str) -> str:
        value = value.upper()
        if not value.isalpha():
            raise ValueError("Country code must contain two letters.")
        return value


class LocationPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    country_code: str
    county: str | None
    sub_county: str | None
    locality: str | None
    latitude: float
    longitude: float
    is_active: bool
    created_at: datetime


class FarmBoundaryPoint(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)


class FarmCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    county: str = Field(min_length=2, max_length=100)
    crop_type: str | None = Field(default=None, max_length=80)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    area_hectares: float | None = Field(default=None, gt=0, le=1_000_000)
    boundary_points: list[FarmBoundaryPoint] = Field(default_factory=list, max_length=500)

    @field_validator("boundary_points")
    @classmethod
    def validate_boundary_points(cls, value: list[FarmBoundaryPoint]) -> list[FarmBoundaryPoint]:
        if value and len(value) < 3:
            raise ValueError("A farm boundary needs at least three recorded corners.")
        return value


class FarmBoundaryUpdate(BaseModel):
    boundary_points: list[FarmBoundaryPoint] = Field(min_length=3, max_length=500)
    area_hectares: float | None = Field(default=None, gt=0, le=1_000_000)


class FarmPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    county: str
    crop_type: str | None
    latitude: float
    longitude: float
    area_hectares: float | None
    boundary_points: list[FarmBoundaryPoint] | None = None
    created_at: datetime


class FarmMediaPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    farm_id: int
    media_type: str
    mime_type: str
    file_name: str
    source_name: str | None = None
    source_url: str | None = None
    created_at: datetime


class ApiIntegrationUpdate(BaseModel):
    endpoint_url: str | None = Field(default=None, max_length=1000)
    auth_type: str = Field(default="none", max_length=32)
    auth_field: str | None = Field(default=None, max_length=100)
    credentials: str | None = Field(default=None, max_length=4096)
    clear_credentials: bool = False
    enabled: bool = False
    validated_for_farmers: bool = False
    validation_reference: str | None = Field(default=None, max_length=500)
    monthly_limit: int | None = Field(default=None, ge=1, le=100_000_000)
    extra_config: dict[str, Any] = Field(default_factory=dict)

    @field_validator("auth_type")
    @classmethod
    def validate_auth_type(cls, value: str) -> str:
        value = value.strip().lower()
        if value not in {"none", "bearer", "api_key_header", "api_key_query", "basic"}:
            raise ValueError("Unsupported integration authentication type.")
        return value

    @field_validator("endpoint_url")
    @classmethod
    def secure_endpoint(cls, value: str | None) -> str | None:
        if value is not None:
            value = value.strip()
            if value and not value.lower().startswith("https://"):
                raise ValueError("Integration endpoint must use HTTPS.")
        return value or None

    @model_validator(mode="after")
    def model_validation_reference(self):
        if self.validated_for_farmers and len((self.validation_reference or "").strip()) < 10:
            raise ValueError("A review or validation reference is required before enabling farmer-facing AI.")
        return self


class AiProviderConnectionRequest(BaseModel):
    provider: str = Field(min_length=2, max_length=32, pattern=r"^[a-z][a-z0-9_-]*$")
    provider_name: str | None = Field(default=None, max_length=100)
    endpoint_url: str | None = Field(default=None, max_length=1000)
    api_key: str = Field(min_length=8, max_length=4096)
    model_id: str | None = Field(default=None, max_length=200)

    @field_validator("provider")
    @classmethod
    def normalize_provider(cls, value: str) -> str:
        return value.strip().lower()

    @field_validator("endpoint_url")
    @classmethod
    def secure_endpoint(cls, value: str | None) -> str | None:
        if value is not None:
            value = value.strip()
            if value and not value.lower().startswith("https://"):
                raise ValueError("AI provider endpoint must use HTTPS.")
        return value or None

    @field_validator("api_key")
    @classmethod
    def normalize_api_key(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 8:
            raise ValueError("Enter a valid provider API key.")
        return value

    @field_validator("model_id")
    @classmethod
    def normalize_model_id(cls, value: str | None) -> str | None:
        return value.strip() if value else None


class CustomApiCreate(ApiIntegrationUpdate):
    key: str = Field(min_length=3, max_length=60, pattern=r"^[a-z][a-z0-9_-]*$")
    name: str = Field(min_length=2, max_length=160)
    category: str = Field(min_length=2, max_length=80)
    description: str = Field(min_length=10, max_length=1000)
    docs_url: str | None = Field(default=None, max_length=1000)
    modules: list[str] = Field(default_factory=list, max_length=20)


class LivestockAnimalCreate(BaseModel):
    farm_id: int | None = Field(default=None, gt=0)
    species: str = Field(min_length=2, max_length=40)
    name: str | None = Field(default=None, max_length=120)
    tag_number: str | None = Field(default=None, max_length=80)
    age_months: int | None = Field(default=None, ge=0, le=1200)
    notes: str | None = Field(default=None, max_length=2000)


class LivestockAnimalPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    farm_id: int | None
    species: str
    name: str | None
    tag_number: str | None
    age_months: int | None
    notes: str | None
    created_at: datetime


class LivestockAssessmentCreate(BaseModel):
    animal_id: int | None = Field(default=None, gt=0)
    species: str = Field(min_length=2, max_length=40)
    symptoms: str = Field(min_length=10, max_length=5000)
    duration: str | None = Field(default=None, max_length=120)


class LivestockAssessmentPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    animal_id: int | None
    species: str
    symptoms: str
    duration: str | None
    status: str
    urgency: str
    result: dict[str, Any]
    model_provider: str | None
    model_version: str | None
    created_at: datetime


class LivestockCareRecordCreate(BaseModel):
    record_type: str = Field(min_length=3, max_length=24)
    event_date: date
    summary: str = Field(min_length=3, max_length=500)
    medicine_label: str | None = Field(default=None, max_length=180)
    practitioner: str | None = Field(default=None, max_length=180)
    next_due_date: date | None = None
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("record_type")
    @classmethod
    def valid_record_type(cls, value: str) -> str:
        value = value.strip().lower()
        if value not in {"vaccination", "treatment", "checkup", "other"}:
            raise ValueError("Record type must be vaccination, treatment, checkup, or other.")
        return value


class LivestockCareRecordPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    animal_id: int
    record_type: str
    event_date: date
    summary: str
    medicine_label: str | None
    practitioner: str | None
    next_due_date: date | None
    notes: str | None
    created_at: datetime


class CropScanPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    farm_id: int | None
    crop_type: str
    notes: str | None
    status: str
    result: dict[str, Any] | None
    model_provider: str | None
    model_version: str | None
    created_at: datetime


class CropScanReanalyzeRequest(BaseModel):
    consent_to_model: bool = Field(..., description="Explicitly consent to sending the stored crop photo to the configured model.")


class AgriculturePredictionCreate(BaseModel):
    farm_id: int = Field(gt=0)
    crop_type: str | None = Field(default=None, max_length=80)
    planting_date: date | None = None
    soil_type: str | None = Field(default=None, max_length=100)
    irrigation_method: str | None = Field(default=None, max_length=100)
    consent_to_model: bool = Field(default=False, description="Explicitly consent to sending farm details and coordinates to the configured model provider.")


class AgriculturePredictionPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    farm_id: int
    crop_type: str
    planting_date: date | None
    soil_type: str | None
    irrigation_method: str | None
    status: str
    result: dict[str, Any] | None
    model_provider: str | None
    model_version: str | None
    created_at: datetime


class AgricultureLearningFeedback(BaseModel):
    source_kind: str = Field(min_length=3, max_length=32)
    source_id: int = Field(gt=0)
    corrected_label: str = Field(min_length=2, max_length=300)
    label_source: str = Field(min_length=3, max_length=240)
    observed_outcome: str | None = Field(default=None, max_length=3000)
    farmer_notes: str | None = Field(default=None, max_length=2000)
    training_consent: bool

    @field_validator("source_kind")
    @classmethod
    def valid_source_kind(cls, value: str) -> str:
        value = value.strip().lower()
        if value not in {"crop_scan", "livestock_assessment", "farm_prediction"}:
            raise ValueError("Choose a supported crop, livestock or farm prediction record.")
        return value

    @field_validator("training_consent")
    @classmethod
    def require_learning_consent(cls, value: bool) -> bool:
        if not value:
            raise ValueError("Consent is required before this case can be submitted for learning review.")
        return value


class AgricultureLearningReview(BaseModel):
    decision: str
    reviewer_notes: str = Field(min_length=10, max_length=2000)

    @field_validator("decision")
    @classmethod
    def valid_decision(cls, value: str) -> str:
        value = value.strip().lower()
        if value not in {"approved", "rejected"}:
            raise ValueError("Decision must be approved or rejected.")
        return value


class AgricultureKnowledgeSourceCreate(BaseModel):
    url: str = Field(min_length=12, max_length=2000)
    category: str = Field(min_length=3, max_length=24)

    @field_validator("url", mode="before")
    @classmethod
    def clean_source_url(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value

    @field_validator("category")
    @classmethod
    def valid_source_category(cls, value: str) -> str:
        value = value.strip().lower()
        if value not in {"crop", "livestock", "farm", "general"}:
            raise ValueError("Category must be crop, livestock, farm, or general.")
        return value


class AgricultureKnowledgeSourceUpdate(BaseModel):
    enabled: bool


class NotificationPreferences(BaseModel):
    email_alerts_enabled: bool
    phone_alerts_enabled: bool
    in_app_alerts_enabled: bool
    phone_delivery_channel: str | None
    phone_verified: bool
    phone_number: str | None
    channels_available: dict[str, bool]


class NotificationPreferencesUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email_alerts_enabled: bool | None = None
    phone_alerts_enabled: bool | None = None
    in_app_alerts_enabled: bool | None = None


class PhoneVerificationRequest(BaseModel):
    phone_number: str = Field(pattern=r"^\+[1-9]\d{7,14}$")


class PhoneVerificationConfirm(BaseModel):
    code: str = Field(pattern=r"^\d{6}$")


class IdentityReviewUpdate(BaseModel):
    status: str
    reviewer_notes: str | None = Field(default=None, max_length=1000)

    @field_validator("status")
    @classmethod
    def valid_identity_status(cls, value: str) -> str:
        value = value.lower().strip()
        if value not in {"verified", "rejected"}:
            raise ValueError("Identity status must be verified or rejected.")
        return value

    @model_validator(mode="after")
    def rejection_requires_reason(self):
        if self.status == "rejected" and not (self.reviewer_notes or "").strip():
            raise ValueError("Add a short review note when rejecting an identity submission.")
        return self


class AdminSmsSend(BaseModel):
    recipient_user_ids: list[int] = Field(min_length=1, max_length=50)
    message_type: Literal["platform_update", "flood_safety", "custom"]
    message: str | None = Field(default=None, max_length=1500)

    @field_validator("recipient_user_ids")
    @classmethod
    def unique_recipients(cls, value: list[int]) -> list[int]:
        if any(user_id < 1 for user_id in value) or len(set(value)) != len(value):
            raise ValueError("Choose each recipient once.")
        return value

    @field_validator("message", mode="before")
    @classmethod
    def trim_message(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def validate_message_choice(self):
        if self.message_type == "custom" and not self.message:
            raise ValueError("Enter a custom SMS message.")
        if self.message_type != "custom" and self.message:
            raise ValueError("Fixed message templates do not accept a custom message body.")
        return self


class TrainingJobCreate(BaseModel):
    dataset_id: int = Field(gt=0)


class ResearchDatasetPublic(BaseModel):
    id: int
    filename: str
    sha256: str
    byte_size: int
    provenance: dict[str, Any]
    status: str
    created_at: datetime


class ModelReview(BaseModel):
    decision: str
    notes: str = Field(min_length=15, max_length=3000)

    @field_validator("decision")
    @classmethod
    def decision_value(cls, value: str) -> str:
        if value not in {"accept_for_external_review", "reject"}:
            raise ValueError("Decision must be accept_for_external_review or reject.")
        return value


class ObservationCreate(BaseModel):
    location_name: str = Field(min_length=2, max_length=120)
    county: str = Field(min_length=2, max_length=100)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    rainfall_mm: float | None = Field(default=None, ge=0, le=2000)
    river_level_m: float | None = Field(default=None, ge=0, le=100)
    notes: str | None = Field(default=None, max_length=3000)
    observed_at: datetime | None = None


class ObservationReview(BaseModel):
    status: Literal["verified", "rejected"]
    review_notes: str = Field(min_length=20, max_length=2000)

    @field_validator("review_notes", mode="before")
    @classmethod
    def clean_review_notes(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class CountyAssignmentsUpdate(BaseModel):
    counties: list[str] = Field(max_length=47)

    @field_validator("counties")
    @classmethod
    def clean_counties(cls, value: list[str]) -> list[str]:
        cleaned = [county.strip() for county in value if isinstance(county, str) and county.strip()]
        if len({county.casefold() for county in cleaned}) != len(cleaned):
            raise ValueError("County assignments must be unique.")
        return cleaned


class AlertCreate(BaseModel):
    location_id: int | None = None
    area_label: str = Field(min_length=2, max_length=200)
    severity: str
    title: str = Field(min_length=5, max_length=180)
    message: str = Field(min_length=10, max_length=5000)
    safety_action: str = Field(min_length=10, max_length=3000)
    information_source: str = Field(min_length=5, max_length=500)
    starts_at: datetime | None = None
    expires_at: datetime | None = None

    @field_validator("severity")
    @classmethod
    def severity_value(cls, value: str) -> str:
        value = value.upper()
        if value not in {"LOW", "MODERATE", "HIGH", "VERY HIGH", "EXTREME"}:
            raise ValueError("Unsupported warning severity.")
        return value

    @field_validator("starts_at", "expires_at")
    @classmethod
    def make_datetime_utc(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc) if value is not None else None

    @model_validator(mode="after")
    def validate_window(self):
        if self.starts_at and self.expires_at and self.expires_at <= self.starts_at:
            raise ValueError("Warning expiry must be later than its start time.")
        return self


class RoleUpdate(BaseModel):
    role: str
    is_active: bool | None = None

    @field_validator("role")
    @classmethod
    def allowed_role(cls, value: str) -> str:
        value = value.upper()
        allowed = {"SUPER_ADMIN", "ADMIN", "MONITORING_OFFICER", "RESEARCHER", "RESIDENT"}
        if value not in allowed:
            raise ValueError("Unsupported role.")
        return value

class EmailTokenRequest(BaseModel):
    token: str = Field(min_length=20, max_length=256)


class PasswordResetRequest(BaseModel):
    email: EmailStr


class PasswordResetComplete(BaseModel):
    token: str = Field(min_length=20, max_length=256)
    new_password: str = Field(min_length=12, max_length=128)


class ApiMessage(BaseModel):
    message: str


class WeatherBundle(BaseModel):
    location_id: int
    provider: str
    product_kind: str
    retrieved_at: datetime
    valid_at: datetime | None
    attribution: str
    current: dict[str, Any]
    hourly: list[dict[str, Any]]
    stale_after_minutes: int = 90


class GuestAccessSettingsUpdate(BaseModel):
    enabled: bool
    public_modules: list[str] = Field(max_length=12)
    requests_per_minute: int = Field(ge=5, le=300)
    session_minutes: int = Field(ge=15, le=1440)

    @field_validator("public_modules")
    @classmethod
    def only_supported_public_modules(cls, value: list[str]) -> list[str]:
        allowed = {"dashboard", "map", "alerts", "weather", "predictions", "agriculture", "education"}
        cleaned = [item.strip().lower() for item in value]
        if len(cleaned) != len(set(cleaned)) or any(item not in allowed for item in cleaned):
            raise ValueError("Choose unique supported public modules.")
        return cleaned
