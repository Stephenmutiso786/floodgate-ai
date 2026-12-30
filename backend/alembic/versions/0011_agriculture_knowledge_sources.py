"""Store administrator-managed public agriculture knowledge sources.

Revision ID: 0011_agriculture_knowledge_sources
Revises: 0010_county_weather_snapshots
"""
from alembic import op
import sqlalchemy as sa


revision = "0011_agriculture_knowledge_sources"
down_revision = "0010_county_weather_snapshots"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "agriculture_knowledge_sources" not in inspector.get_table_names():
        op.create_table(
            "agriculture_knowledge_sources",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("title", sa.String(length=200), nullable=False),
            sa.Column("url", sa.String(length=2000), nullable=False),
            sa.Column("fetched_url", sa.String(length=2000), nullable=True),
            sa.Column("category", sa.String(length=24), nullable=False),
            sa.Column("text_content", sa.Text(), nullable=False),
            sa.Column("content_sha256", sa.String(length=64), nullable=True),
            sa.Column("status", sa.String(length=24), nullable=False, server_default="pending"),
            sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("last_checked_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("last_fetched_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("last_error", sa.String(length=500), nullable=True),
            sa.Column("created_by_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("url", name="uq_agri_knowledge_source_url"),
        )
    inspector = sa.inspect(bind)
    indexes = {index["name"] for index in inspector.get_indexes("agriculture_knowledge_sources")}
    for name, columns in (
        ("ix_agriculture_knowledge_sources_category", ["category"]),
        ("ix_agriculture_knowledge_sources_status", ["status"]),
        ("ix_agriculture_knowledge_sources_enabled", ["enabled"]),
        ("ix_agri_knowledge_source_category_status", ["category", "status", "enabled"]),
        ("ix_agriculture_knowledge_sources_created_at", ["created_at"]),
    ):
        if name not in indexes:
            op.create_index(name, "agriculture_knowledge_sources", columns)


def downgrade() -> None:
    op.drop_index("ix_agriculture_knowledge_sources_created_at", table_name="agriculture_knowledge_sources")
    op.drop_index("ix_agri_knowledge_source_category_status", table_name="agriculture_knowledge_sources")
    op.drop_index("ix_agriculture_knowledge_sources_enabled", table_name="agriculture_knowledge_sources")
    op.drop_index("ix_agriculture_knowledge_sources_status", table_name="agriculture_knowledge_sources")
    op.drop_index("ix_agriculture_knowledge_sources_category", table_name="agriculture_knowledge_sources")
    op.drop_table("agriculture_knowledge_sources")
