"""Add social post filters, themes, audio tracks, and user tags."""

from alembic import op
import sqlalchemy as sa


revision = "0018_social_post_creative_tools"
down_revision = "0017_social_admin_controls"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("social_posts", sa.Column(
        "photo_filter", sa.String(length=24), nullable=False, server_default="original"))
    op.add_column("social_posts", sa.Column(
        "photo_theme", sa.String(length=24), nullable=False, server_default="classic"))
    op.add_column("social_posts", sa.Column("audio_data", sa.LargeBinary(), nullable=True))
    op.add_column("social_posts", sa.Column("audio_mime_type", sa.String(length=80), nullable=True))
    op.add_column("social_posts", sa.Column("audio_title", sa.String(length=120), nullable=True))
    op.create_table(
        "social_post_tags",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("post_id", sa.Integer(), sa.ForeignKey("social_posts.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("tag_type", sa.String(length=12), nullable=False, server_default="tag"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("post_id", "user_id", "tag_type", name="uq_social_post_user_tag"),
    )
    op.create_index("ix_social_post_tags_post_id", "social_post_tags", ["post_id"])
    op.create_index("ix_social_post_tags_user_id", "social_post_tags", ["user_id"])
    op.create_index("ix_social_post_tags_post_type", "social_post_tags", ["post_id", "tag_type"])


def downgrade() -> None:
    op.drop_index("ix_social_post_tags_post_type", table_name="social_post_tags")
    op.drop_index("ix_social_post_tags_user_id", table_name="social_post_tags")
    op.drop_index("ix_social_post_tags_post_id", table_name="social_post_tags")
    op.drop_table("social_post_tags")
    op.drop_column("social_posts", "audio_title")
    op.drop_column("social_posts", "audio_mime_type")
    op.drop_column("social_posts", "audio_data")
    op.drop_column("social_posts", "photo_theme")
    op.drop_column("social_posts", "photo_filter")
