"""Add account controls for comments, messages, and post downloads."""

from alembic import op
import sqlalchemy as sa


revision = "0020_social_privacy_controls"
down_revision = "0019_legacy_account_badges"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for name in ("allow_comments", "allow_messages", "allow_downloads"):
        op.add_column("users", sa.Column(name, sa.Boolean(), nullable=False,
                                          server_default=sa.true()))
    op.add_column("users", sa.Column("in_app_alerts_enabled", sa.Boolean(), nullable=False,
                                      server_default=sa.true()))


def downgrade() -> None:
    op.drop_column("users", "in_app_alerts_enabled")
    for name in ("allow_downloads", "allow_messages", "allow_comments"):
        op.drop_column("users", name)
