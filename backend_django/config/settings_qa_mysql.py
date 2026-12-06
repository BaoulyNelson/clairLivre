"""QA-only MariaDB settings. Never points to the production database."""
import os

from .settings import *  # noqa: F403


DEBUG = True
ALLOWED_HOSTS = ["localhost", "127.0.0.1", "testserver"]

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.mysql",
        "NAME": os.environ.get("CLAIRLIVRE_QA_MYSQL_DB", "ClairLivre_qa"),
        "USER": os.environ.get("CLAIRLIVRE_QA_MYSQL_USER", "clairlivre_qa"),
        "PASSWORD": os.environ.get(
            "CLAIRLIVRE_QA_MYSQL_PASSWORD",
            "ClairLivre-QA-3307!",
        ),
        "HOST": "127.0.0.1",
        "PORT": os.environ.get("CLAIRLIVRE_QA_MYSQL_PORT", "3307"),
        "OPTIONS": {
            "charset": "utf8mb4",
            "init_command": "SET sql_mode='STRICT_TRANS_TABLES'",
        },
        "CONN_MAX_AGE": 0,
    }
}

EMAIL_BACKEND = "django.core.mail.backends.console.EmailBackend"
