"""Add county assignment records for monitoring officers.

Revision ID: 0015_county_scoped_operations
Revises: 0014_community_observation_review
"""
import sqlalchemy as sa
from alembic import op

revision = "0015_county_scoped_operations"
down_revision = "0014_community_observation_review"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if "user_county_assignments" not in sa.inspect(op.get_bind()).get_table_names():
        op.create_table(
            "user_county_assignments",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("county", sa.String(length=100), nullable=False),
            sa.Column("assigned_by_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("assigned_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("user_id", "county", name="uq_user_county_assignment"),
        )
    indexes = {index["name"] for index in sa.inspect(op.get_bind()).get_indexes("user_county_assignments")}
    if "ix_user_county_assignments_user_id" not in indexes:
        op.create_index("ix_user_county_assignments_user_id", "user_county_assignments", ["user_id"])
    if "ix_user_county_assignment_county" not in indexes:
        op.create_index("ix_user_county_assignment_county", "user_county_assignments", ["county"])


def downgrade() -> None:
    if "user_county_assignments" in sa.inspect(op.get_bind()).get_table_names():
        op.drop_table("user_county_assignments")
