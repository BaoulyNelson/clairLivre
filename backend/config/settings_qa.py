"""Isolated QA settings; never connects to the configured MySQL database."""
import os
from pathlib import Path

os.environ["DJANGO_DEBUG"] = "1"

from .settings import *  # noqa: F403


DEBUG = True
ALLOWED_HOSTS = ["localhost", "127.0.0.1", "testserver"]
_qa_db_path = Path(
    os.environ.get("CLAIRLIVRE_QA_DB", BASE_DIR / "testdata" / "clairlivre_qa.sqlite3")  # noqa: F405
).resolve()
_qa_db_path.parent.mkdir(parents=True, exist_ok=True)
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": str(_qa_db_path),
        "CONN_MAX_AGE": 0,
    }
}
EMAIL_BACKEND = "django.core.mail.backends.console.EmailBackend"
