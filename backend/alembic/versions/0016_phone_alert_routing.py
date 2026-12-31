"""Replace user-selected SMS/WhatsApp warning channels with system routing.

Revision ID: 0016_phone_alert_routing
Revises: 0015_county_scoped_operations
"""
import sqlalchemy as sa
from alembic import op

revision = "0016_phone_alert_routing"
down_revision = "0015_county_scoped_operations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {column["name"] for column in sa.inspect(op.get_bind()).get_columns("users")}
    if "phone_alerts_enabled" not in columns:
        op.add_column("users", sa.Column(
            "phone_alerts_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.execute(sa.text(
        "UPDATE users SET phone_alerts_enabled = "
        "CASE WHEN COALESCE(sms_alerts_enabled, FALSE) OR "
        "COALESCE(whatsapp_alerts_enabled, FALSE) THEN TRUE ELSE FALSE END"
    ))


def downgrade() -> None:
    columns = {column["name"] for column in sa.inspect(op.get_bind()).get_columns("users")}
    if "phone_alerts_enabled" in columns:
        op.drop_column("users", "phone_alerts_enabled")
