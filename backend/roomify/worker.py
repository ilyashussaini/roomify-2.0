import logging
import time

from sqlalchemy import select
from sqlalchemy.exc import OperationalError

from .storage import Project, Session
from .vision import detect_rooms
from .render import process_design

logger = logging.getLogger(__name__)


def process_one() -> bool:
    # Keep the claim and completion in one transaction. A worker crash releases
    # the row lock and rolls back to queued so another worker can pick it up.
    with Session.begin() as session:
        project = session.scalars(
            select(Project).where(Project.status == "queued")
            .order_by(Project.id).limit(1).with_for_update(skip_locked=True)
        ).first()
        if project is None:
            return False
        try:
            project.rooms = detect_rooms(project.image)
            project.status = "ready"
        except Exception:
            logger.exception("Room detection failed for project %s", project.id)
            project.status = "failed"
        return True


def main():
    logging.basicConfig(level=logging.INFO)
    while True:
        try:
            detected = process_one()
            if process_design(Session) or detected:
                continue
        except OperationalError:
            logger.warning("Database unavailable. Retrying in one second.")
        time.sleep(1)


if __name__ == "__main__":
    main()
