"""Keep blue badges on accounts that existed before badge applications."""

from alembic import op
import sqlalchemy as sa


revision = "0019_legacy_account_badges"
down_revision = "0018_social_post_creative_tools"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("legacy_badge_verified", sa.Boolean(), nullable=False,
                  server_default=sa.false()),
    )
    op.execute(sa.text("UPDATE users SET legacy_badge_verified = TRUE"))


def downgrade() -> None:
    op.drop_column("users", "legacy_badge_verified")
