"""Add public social home, messaging, account handles and moderation.

Revision ID: 0013_social_home_and_messaging
Revises: 0012_identity_selfie_capture
"""
import sqlalchemy as sa
from alembic import op

from app.core import Base
from app import models  # noqa: F401 - register social tables with metadata

revision = "0013_social_home_and_messaging"
down_revision = "0012_identity_selfie_capture"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    user_columns = {column["name"] for column in inspector.get_columns("users")}
    if "username" not in user_columns:
        op.add_column("users", sa.Column("username", sa.String(length=24), nullable=True))
    if "bio" not in user_columns:
        op.add_column("users", sa.Column("bio", sa.String(length=240), nullable=True))
    if "account_status" not in user_columns:
        op.add_column("users", sa.Column("account_status", sa.String(length=24), nullable=False,
                                          server_default="active"))
    if "suspended_until" not in user_columns:
        op.add_column("users", sa.Column("suspended_until", sa.DateTime(timezone=True), nullable=True))
    if "is_private" not in user_columns:
        op.add_column("users", sa.Column("is_private", sa.Boolean(), nullable=False,
                                          server_default=sa.false()))

    inspector = sa.inspect(bind)
    user_indexes = {index["name"] for index in inspector.get_indexes("users")}
    if "ix_users_username" not in user_indexes:
        op.create_index("ix_users_username", "users", ["username"], unique=True)
    if "ix_users_account_status" not in user_indexes:
        op.create_index("ix_users_account_status", "users", ["account_status"])

    # The foundation revision creates tables from current metadata on a fresh
    # install. On an existing deployment this creates only new social tables.
    Base.metadata.create_all(bind=bind, checkfirst=True)


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())
    for table in ("social_moderation_appeals", "social_moderation_actions", "social_content_reports",
                  "social_messages", "social_conversations", "anonymous_social_likes", "social_likes",
                  "social_blocks", "social_follows", "social_stories", "social_comments", "social_posts"):
        if table in existing_tables:
            op.drop_table(table)
    inspector = sa.inspect(bind)
    user_indexes = {index["name"] for index in inspector.get_indexes("users")}
    for name in ("ix_users_account_status", "ix_users_username"):
        if name in user_indexes:
            op.drop_index(name, table_name="users")
    user_columns = {column["name"] for column in sa.inspect(bind).get_columns("users")}
    for name in ("is_private", "suspended_until", "account_status", "bio", "username"):
        if name in user_columns:
            op.drop_column("users", name)
