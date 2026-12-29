"""Widen api_integrations.health_status.

'awaiting_model_validation' is 25 characters, longer than the original VARCHAR(24).

Revision ID: 0009_widen_integration_health_status
Revises: 0008_farm_survey_media
"""
from alembic import op
import sqlalchemy as sa

revision = "0009_widen_integration_health_status"
down_revision = "0008_farm_survey_media"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("api_integrations") as batch:
        batch.alter_column("health_status", existing_type=sa.String(24), type_=sa.String(40),
                           existing_nullable=False)


def downgrade() -> None:
    pass
