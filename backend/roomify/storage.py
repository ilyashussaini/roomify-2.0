import os

from sqlalchemy import JSON, LargeBinary, String, create_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker
from sqlalchemy.engine import URL


class Base(DeclarativeBase):
    pass


class Project(Base):
    __tablename__ = "projects"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    image: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    width: Mapped[int]
    height: Mapped[int]
    status: Mapped[str] = mapped_column(String(12), default="queued", index=True)
    rooms: Mapped[list] = mapped_column(JSON, default=list)
    revision: Mapped[int] = mapped_column(default=0)


engine = create_engine(
    os.getenv("DATABASE_URL") or URL.create(
        "postgresql+psycopg", username="roomify", password=os.getenv("POSTGRES_PASSWORD"),
        host=os.getenv("POSTGRES_HOST", "localhost"), database="roomify",
    ),
    pool_pre_ping=True,
)
Session = sessionmaker(engine, expire_on_commit=False)
