"""Serve the real Roomify API with a disposable database for Playwright."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import uvicorn


if __name__ == "__main__":
    with TemporaryDirectory() as directory:
        os.environ.update(
            DATABASE_URL=f"sqlite:///{Path(directory, 'roomify.db').as_posix()}",
            PUTER_STUDIO_KEY="browser-test-publisher-key-for-roomify",
            VISUALIZATION_PROVIDER="mock",
        )
        uvicorn.run("roomify.main:app", app_dir=str(Path.cwd()), host="127.0.0.1", port=4381)
