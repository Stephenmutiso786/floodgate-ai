"""Store modelled daily GloFAS river discharge series.

Revision ID: 0003_glofas_river_discharge
Revises: 0002_phone_alert_preferences
"""
from alembic import op

from app.models import RiverDischargeForecast

revision = "0003_glofas_river_discharge"
down_revision = "0002_phone_alert_preferences"
branch_labels = None
depends_on = None


def upgrade() -> None:
    RiverDischargeForecast.__table__.create(bind=op.get_bind(), checkfirst=True)


def downgrade() -> None:
    RiverDischargeForecast.__table__.drop(bind=op.get_bind(), checkfirst=True)
