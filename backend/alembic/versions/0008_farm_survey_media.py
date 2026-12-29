"""Add private farm survey boundaries and media.

Revision ID: 0008_farm_survey_media
Revises: 0007_account_profile_identity
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

from app.core import Base
from app import models  # noqa: F401 - register metadata

revision = "0008_farm_survey_media"
down_revision = "0007_account_profile_identity"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    columns = {column["name"] for column in inspect(bind).get_columns("farms")}
    if "boundary_points" not in columns:
        op.add_column("farms", sa.Column("boundary_points", sa.JSON(), nullable=True))
    Base.metadata.create_all(bind=bind, checkfirst=True)


def downgrade() -> None:
    bind = op.get_bind()
    table = Base.metadata.tables.get("farm_media")
    if table is not None:
        table.drop(bind=bind, checkfirst=True)
    columns = {column["name"] for column in inspect(bind).get_columns("farms")}
    if "boundary_points" in columns:
        with op.batch_alter_table("farms") as batch:
            batch.drop_column("boundary_points")
