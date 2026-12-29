"""Add profile completion and private identity verification records.

Revision ID: 0007_account_profile_identity
Revises: 0006_guest_explore_access
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

from app.core import Base
from app import models  # noqa: F401 - register metadata

revision = "0007_account_profile_identity"
down_revision = "0006_guest_explore_access"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {column["name"] for column in inspect(op.get_bind()).get_columns("users")}
    if "profile_complete" not in columns:
        op.add_column("users", sa.Column("profile_complete", sa.Boolean(), nullable=False, server_default=sa.true()))
    if "identity_status" not in columns:
        op.add_column("users", sa.Column("identity_status", sa.String(length=24), nullable=False,
                                         server_default="not_submitted"))
    if "has_profile_picture" not in columns:
        op.add_column("users", sa.Column("has_profile_picture", sa.Boolean(), nullable=False, server_default=sa.false()))
    Base.metadata.create_all(bind=op.get_bind(), checkfirst=True)


def downgrade() -> None:
    for name in ("identity_verifications", "user_profile_images"):
        table = Base.metadata.tables.get(name)
        if table is not None:
            table.drop(bind=op.get_bind(), checkfirst=True)
    columns = {column["name"] for column in inspect(op.get_bind()).get_columns("users")}
    for column in ("has_profile_picture", "identity_status", "profile_complete"):
        if column in columns:
            op.drop_column("users", column)
