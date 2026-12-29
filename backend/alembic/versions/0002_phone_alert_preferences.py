"""Add verified phone numbers and SMS/WhatsApp alert preferences.

Revision ID: 0002_phone_alert_preferences
Revises: 0001_platform_foundation
"""
from alembic import op
import sqlalchemy as sa

from app.models import PhoneVerification

revision = "0002_phone_alert_preferences"
down_revision = "0001_platform_foundation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    columns = {column["name"] for column in sa.inspect(bind).get_columns("users")}
    if "phone_number" not in columns:
        op.add_column("users", sa.Column("phone_number", sa.String(length=16), nullable=True))
    if "phone_verified" not in columns:
        op.add_column("users", sa.Column("phone_verified", sa.Boolean(), nullable=False, server_default=sa.false()))
    if "sms_alerts_enabled" not in columns:
        op.add_column("users", sa.Column("sms_alerts_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))
    if "whatsapp_alerts_enabled" not in columns:
        op.add_column("users", sa.Column("whatsapp_alerts_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))

    inspector = sa.inspect(bind)
    unique_names = {constraint.get("name") for constraint in inspector.get_unique_constraints("users")}
    unique_indexes = {index.get("name") for index in inspector.get_indexes("users") if index.get("unique")}
    if "uq_users_phone_number" not in unique_names | unique_indexes:
        op.create_index("uq_users_phone_number", "users", ["phone_number"], unique=True)
    PhoneVerification.__table__.create(bind=bind, checkfirst=True)


def downgrade() -> None:
    bind = op.get_bind()
    PhoneVerification.__table__.drop(bind=bind, checkfirst=True)
    columns = {column["name"] for column in sa.inspect(bind).get_columns("users")}
    names = [name for name in ("whatsapp_alerts_enabled", "sms_alerts_enabled", "phone_verified", "phone_number")
             if name in columns]
    if bind.dialect.name == "sqlite" and names:
        with op.batch_alter_table("users") as batch:
            for name in names:
                batch.drop_column(name)
    else:
        for name in names:
            op.drop_column("users", name)
