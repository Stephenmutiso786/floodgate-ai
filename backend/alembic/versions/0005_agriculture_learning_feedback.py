"""Add consented and reviewed agriculture learning cases.

Revision ID: 0005_agriculture_learning_feedback
Revises: 0004_agriculture_and_api_management
"""
from alembic import op

from app.core import Base
from app import models  # noqa: F401 - register metadata

revision = "0005_agriculture_learning_feedback"
down_revision = "0004_agriculture_and_api_management"
branch_labels = None
depends_on = None


def upgrade() -> None:
    Base.metadata.create_all(bind=op.get_bind(), checkfirst=True)


def downgrade() -> None:
    table = Base.metadata.tables.get("agriculture_learning_cases")
    if table is not None:
        table.drop(bind=op.get_bind(), checkfirst=True)
