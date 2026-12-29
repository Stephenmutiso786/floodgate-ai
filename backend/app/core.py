from __future__ import annotations

from functools import cached_property
from typing import Generator

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker


class Settings(BaseSettings):
    app_name: str = "FLOOD GATE"
    app_env: str = "development"
    database_url: str = "sqlite:///./flood_gate_dev.db"
    cors_origins: str = "http://localhost:5173"
    jwt_secret: SecretStr = SecretStr("local-development-secret-change-before-production")
    integration_encryption_key: SecretStr | None = None
    access_token_minutes: int = 60
    refresh_token_days: int = 30
    cookie_secure: bool = False
    cookie_samesite: str = "lax"
    frontend_base_url: str = "http://localhost:5173"
    require_email_verification: bool = False
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: SecretStr | None = None
    smtp_from: str | None = None
    smtp_starttls: bool = True
    redis_url: str | None = None
    celery_broker_url: str | None = None
    open_meteo_timeout_seconds: float = 12.0
    open_meteo_user_agent: str = "FLOOD-GATE/1.0 (environmental research platform)"
    flood_api_url: str = "https://flood-api.open-meteo.com/v1/flood"
    flood_api_timeout_seconds: float = 20.0
    flood_api_forecast_days: int = 30
    flood_api_past_days: int = 14
    flood_api_key: SecretStr | None = None
    geocoder_provider: str = "none"
    geocoder_base_url: str = "https://nominatim.openstreetmap.org"
    geocoder_user_agent: str | None = None
    max_research_dataset_bytes: int = 20 * 1024 * 1024
    sms_provider: str = "none"
    sms_api_base_url: str = "https://api.africastalking.com/version1/messaging"
    sms_username: str | None = None
    sms_api_key: SecretStr | None = None
    sms_sender_id: str | None = None
    whatsapp_provider: str = "none"
    whatsapp_phone_number_id: str | None = None
    whatsapp_access_token: SecretStr | None = None
    whatsapp_graph_api_version: str = "v27.0"
    whatsapp_template_name: str | None = None
    whatsapp_template_language: str = "en"
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", case_sensitive=False)

    @cached_property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def sqlalchemy_url(self) -> str:
        url = self.database_url
        if url.startswith("postgres://"):
            return "postgresql+psycopg://" + url[len("postgres://"):]
        if url.startswith("postgresql://") and "+" not in url.split(":", 1)[0]:
            return "postgresql+psycopg://" + url[len("postgresql://"):]
        return url

    def validate_runtime(self) -> None:
        if self.app_env.lower() == "production":
            if len(self.jwt_secret.get_secret_value()) < 32 or "change-before-production" in self.jwt_secret.get_secret_value():
                raise RuntimeError("JWT_SECRET must be a unique random value of at least 32 characters in production.")
            if not self.integration_encryption_key or len(self.integration_encryption_key.get_secret_value()) < 32:
                raise RuntimeError("INTEGRATION_ENCRYPTION_KEY must be a unique secret of at least 32 characters in production.")
            if not self.cookie_secure:
                raise RuntimeError("COOKIE_SECURE must be enabled in production.")
            if not self.sqlalchemy_url.startswith("postgresql+psycopg://"):
                raise RuntimeError("DATABASE_URL must point to PostgreSQL in production.")
            if self.cors_origin_list == ["*"] or not self.cors_origin_list:
                raise RuntimeError("CORS_ORIGINS must contain explicit production origins.")
            if self.require_email_verification and not (self.smtp_host and self.smtp_from):
                raise RuntimeError("SMTP_HOST and SMTP_FROM are required when email verification is enabled.")
            if not self.redis_url:
                raise RuntimeError("REDIS_URL is required in production for shared rate limits and background jobs.")
            if self.geocoder_provider.lower() == "nominatim" and not self.geocoder_user_agent:
                raise RuntimeError("GEOCODER_USER_AGENT must identify the application and provide a contact when Nominatim is enabled.")
            if "contact" in self.open_meteo_user_agent.lower() or "research platform" in self.open_meteo_user_agent.lower():
                raise RuntimeError("OPEN_METEO_USER_AGENT must identify the deployed application and an operator contact.")
            if not self.flood_api_url.lower().startswith("https://"):
                raise RuntimeError("FLOOD_API_URL must use HTTPS in production.")
            if self.sms_provider.lower() not in {"none", "africastalking"}:
                raise RuntimeError("SMS_PROVIDER must be 'none' or 'africastalking'.")
            if self.sms_provider.lower() == "africastalking" and not (self.sms_username and self.sms_api_key):
                raise RuntimeError("SMS_USERNAME and SMS_API_KEY are required for Africa's Talking SMS.")
            if self.sms_provider.lower() == "africastalking" and not self.sms_api_base_url.lower().startswith("https://"):
                raise RuntimeError("SMS_API_BASE_URL must use HTTPS in production.")
            if self.whatsapp_provider.lower() not in {"none", "meta_cloud"}:
                raise RuntimeError("WHATSAPP_PROVIDER must be 'none' or 'meta_cloud'.")
            if self.whatsapp_provider.lower() == "meta_cloud" and not (
                self.whatsapp_phone_number_id and self.whatsapp_access_token and self.whatsapp_template_name
            ):
                raise RuntimeError("Meta WhatsApp phone number ID, access token, and approved template name are required.")


settings = Settings()


class Base(DeclarativeBase):
    pass


def make_engine(url: str | None = None):
    db_url = url or settings.sqlalchemy_url
    connect_args = {"check_same_thread": False} if db_url.startswith("sqlite") else {}
    return create_engine(db_url, pool_pre_ping=True, connect_args=connect_args)


engine = make_engine()
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
