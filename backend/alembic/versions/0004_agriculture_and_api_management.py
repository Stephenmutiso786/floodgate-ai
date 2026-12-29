"""Add farmer health workflows and Super Admin API management.

Revision ID: 0004_agriculture_and_api_management
Revises: 0003_glofas_river_discharge
"""
from alembic import op
from sqlalchemy.orm import Session

from app.core import Base
from app import models  # noqa: F401 - register metadata
from app.integrations import CATALOG
from app.models import ApiIntegration, utcnow

revision = "0004_agriculture_and_api_management"
down_revision = "0003_glofas_river_discharge"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        # Alembic creates this column as VARCHAR(32); this revision ID and the next are longer.
        op.execute("ALTER TABLE alembic_version ALTER COLUMN version_num TYPE VARCHAR(64)")
    Base.metadata.create_all(bind=bind, checkfirst=True)
    with Session(bind=bind) as session:
        for item in CATALOG:
            if session.get(ApiIntegration, item["key"]):
                continue
            session.add(ApiIntegration(
                key=item["key"], display_name=item["name"], category=item["category"],
                endpoint_url=item["endpoint_url"], auth_type=item["auth_type"],
                auth_field=item.get("auth_field"), enabled=item["default_enabled"],
                health_status="available" if item["default_enabled"] else "not_configured",
                created_at=utcnow(), updated_at=utcnow(),
            ))
        session.commit()


def downgrade() -> None:
    bind = op.get_bind()
    for name in (
        "livestock_care_records", "livestock_health_assessments", "livestock_animals",
        "crop_scans", "api_integration_logs", "api_integrations",
    ):
        table = Base.metadata.tables.get(name)
        if table is not None:
            table.drop(bind=bind, checkfirst=True)
