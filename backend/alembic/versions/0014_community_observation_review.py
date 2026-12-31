"""Add human review state to community flood observations.

Revision ID: 0014_community_observation_review
Revises: 0013_social_home_and_messaging
"""
import sqlalchemy as sa
from alembic import op

revision = "0014_community_observation_review"
down_revision = "0013_social_home_and_messaging"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    columns = {column["name"] for column in sa.inspect(bind).get_columns("observations")}
    with op.batch_alter_table("observations") as batch:
        if "review_status" not in columns:
            batch.add_column(sa.Column("review_status", sa.String(length=24), nullable=False,
                                       server_default="pending"))
        if "reviewed_by_id" not in columns:
            batch.add_column(sa.Column("reviewed_by_id", sa.Integer(),
                                       sa.ForeignKey("users.id", name="fk_observations_reviewed_by_id_users",
                                                      ondelete="SET NULL"), nullable=True))
        if "reviewed_at" not in columns:
            batch.add_column(sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True))
        if "review_notes" not in columns:
            batch.add_column(sa.Column("review_notes", sa.Text(), nullable=True))

    indexes = {index["name"] for index in sa.inspect(bind).get_indexes("observations")}
    if "ix_observations_review_status" not in indexes:
        op.create_index("ix_observations_review_status", "observations", ["review_status"])


def downgrade() -> None:
    bind = op.get_bind()
    indexes = {index["name"] for index in sa.inspect(bind).get_indexes("observations")}
    if "ix_observations_review_status" in indexes:
        op.drop_index("ix_observations_review_status", table_name="observations")
    columns = {column["name"] for column in sa.inspect(bind).get_columns("observations")}
    with op.batch_alter_table("observations") as batch:
        for name in ("review_notes", "reviewed_at", "reviewed_by_id", "review_status"):
            if name in columns:
                batch.drop_column(name)
