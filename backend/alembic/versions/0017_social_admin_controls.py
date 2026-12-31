"""Add time-boxed community impersonation sessions."""

from alembic import op
import sqlalchemy as sa

revision = "0017_social_admin_controls"
down_revision = "0016_phone_alert_routing"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "social_impersonation_sessions",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("admin_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("target_user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_social_impersonation_sessions_admin_id", "social_impersonation_sessions", ["admin_id"])
    op.create_index("ix_social_impersonation_sessions_target_user_id", "social_impersonation_sessions", ["target_user_id"])
    op.create_index("ix_social_impersonation_sessions_expires_at", "social_impersonation_sessions", ["expires_at"])


def downgrade() -> None:
    op.drop_index("ix_social_impersonation_sessions_expires_at", table_name="social_impersonation_sessions")
    op.drop_index("ix_social_impersonation_sessions_target_user_id", table_name="social_impersonation_sessions")
    op.drop_index("ix_social_impersonation_sessions_admin_id", table_name="social_impersonation_sessions")
    op.drop_table("social_impersonation_sessions")
