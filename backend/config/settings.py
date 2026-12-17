"""Configuration centrale Django 5 / DRF / MySQL pour ClairLivre."""
from datetime import timedelta
import importlib.util
import os
from pathlib import Path
from corsheaders.defaults import default_headers
from django.core.exceptions import ImproperlyConfigured
from django.core.management.utils import get_random_secret_key
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")
load_dotenv(BASE_DIR.parent / ".env")


def _env_bool(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _env_list(name: str, default: list[str]) -> list[str]:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    return [item.strip() for item in raw.split(",") if item.strip()]


DEBUG = _env_bool("DJANGO_DEBUG", default=False)

_WEAK_SECRET_MARKERS = (
    "change-me",
    "changeme",
    "replace-me",
    "your-secret",
    "django-insecure-",
    "secret-key",
    "dev-secret",
)
_raw_secret_key = (os.environ.get("DJANGO_SECRET_KEY") or "").strip()
if not DEBUG:
    _lower_secret = _raw_secret_key.lower()
    if (
        not _raw_secret_key
        or len(_raw_secret_key) < 32
        or any(marker in _lower_secret for marker in _WEAK_SECRET_MARKERS)
    ):
        raise ImproperlyConfigured(
            "DJANGO_SECRET_KEY est obligatoire en production (DJANGO_DEBUG=False), "
            "doit contenir au moins 32 caractères aléatoires et ne pas être une valeur d'exemple."
        )
    SECRET_KEY = _raw_secret_key
else:
    SECRET_KEY = _raw_secret_key or get_random_secret_key()

_PROD_DEFAULT_HOSTS = [
    "www.clairlivre.com",
    "clairlivre.com",
    "clairlivre.pythonanywhere.com",
]
_PROD_DEFAULT_ORIGINS = [
    "https://www.clairlivre.com",
    "https://clairlivre.com",
    "https://clairlivre.pythonanywhere.com",
]

ALLOWED_HOSTS = _env_list(
    "ALLOWED_HOSTS",
    _env_list("DJANGO_ALLOWED_HOSTS", ["localhost", "127.0.0.1"] if DEBUG else _PROD_DEFAULT_HOSTS),
)
if not DEBUG and (not ALLOWED_HOSTS or "*" in ALLOWED_HOSTS):
    raise ImproperlyConfigured(
        "ALLOWED_HOSTS (ou DJANGO_ALLOWED_HOSTS) doit lister explicitement vos domaines en production "
        "et ne pas contenir '*'."
    )

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    # API & Sécurité
    "rest_framework",
    "rest_framework_simplejwt.token_blacklist",
    "corsheaders",
    "django_filters",
    "drf_spectacular",
    # Modules métier ClairLivre
    "apps.noyau.apps.NoyauConfig",
    "apps.utilisateurs.apps.UtilisateursConfig",
    "apps.comptabilite.apps.ComptabiliteConfig",
    "apps.ventes.apps.VentesConfig",
    "apps.achats.apps.AchatsConfig",
    "apps.banque.apps.BanqueConfig",
    "apps.paie_projets.apps.PaieProjetsConfig",
]

_HAS_WHITENOISE = importlib.util.find_spec("whitenoise") is not None

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    *(["whitenoise.middleware.WhiteNoiseMiddleware"] if _HAS_WHITENOISE else []),
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
                "apps.noyau.context_processors.plateforme_admin_branding",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

# Base de données MySQL par défaut (paramètres lus depuis les variables d'environnement)
DB_ENGINE = os.environ.get("DB_ENGINE", "django.db.backends.mysql")
DB_OPTIONS: dict[str, object] = {}
if DB_ENGINE != "django.db.backends.sqlite3":
    DB_OPTIONS["connect_timeout"] = 10
if DB_ENGINE == "django.db.backends.mysql":
    DB_OPTIONS.update(
        {
            "charset": "utf8mb4",
            "init_command": "SET sql_mode='STRICT_TRANS_TABLES'",
        }
    )

DATABASES = {
    "default": {
        "ENGINE": DB_ENGINE,
        "NAME": os.environ.get("DB_NAME", "ClairLivre"),
        "USER": os.environ.get("DB_USER", "root"),
        "PASSWORD": os.environ.get("DB_PASSWORD", ""),
        "HOST": os.environ.get("DB_HOST", "127.0.0.1"),
        "PORT": os.environ.get("DB_PORT", "3306"),
        "CONN_MAX_AGE": 60,
        "ATOMIC_REQUESTS": False,
        "OPTIONS": DB_OPTIONS,
    }
}

AUTH_USER_MODEL = "utilisateurs.Utilisateur"

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 8}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "fr"
LANGUAGES = [
    ("fr", "Français"),
    ("en", "English"),
    ("ht", "Kreyòl ayisyen"),
    ("es", "Español"),
]
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATICFILES_DIRS = [BASE_DIR / "static"] if (BASE_DIR / "static").is_dir() else []
STATIC_ROOT = BASE_DIR / "staticfiles"
MEDIA_URL = "/media/"
MEDIA_ROOT = BASE_DIR / "media"
if _HAS_WHITENOISE and not DEBUG:
    STORAGES = {
        "default": {
            "BACKEND": "django.core.files.storage.FileSystemStorage",
        },
        "staticfiles": {
            "BACKEND": "whitenoise.storage.CompressedStaticFilesStorage",
        },
    }

FRONTEND_DIST_DIR = Path(
    os.environ.get("FRONTEND_DIST_DIR", str(BASE_DIR.parent / "dist"))
).resolve()
# Sur PythonAnywhere (origine unique HTTPS), activer SERVE_FRONTEND_DIST=True pour servir
# dist/index.html, sw.js, manifest.webmanifest et les icônes PWA depuis Django.
# En local (Vite sur le port 3000), laisser False afin que http://127.0.0.1:8000/ renvoie 404.
SERVE_FRONTEND_DIST = _env_bool("SERVE_FRONTEND_DIST", default=False)

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# DRF & Authentification JWT Bearer partagée entre Web, PWA, Desktop et Mobile
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": (
        "apps.utilisateurs.authentication.ClairLivreJWTAuthentication",
    ),
    "DEFAULT_PERMISSION_CLASSES": (
        "rest_framework.permissions.IsAuthenticated",
    ),
    "DEFAULT_FILTER_BACKENDS": (
        "django_filters.rest_framework.DjangoFilterBackend",
        "rest_framework.filters.SearchFilter",
        "rest_framework.filters.OrderingFilter",
    ),
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 50,
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
}

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=30),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=14),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "SIGNING_KEY": os.environ.get("JWT_SIGNING_KEY") or SECRET_KEY,
    "AUTH_HEADER_TYPES": ("Bearer",),
}

SPECTACULAR_SETTINGS = {
    "TITLE": "ClairLivre API",
    "DESCRIPTION": "API REST de comptabilité en partie double et gestion PME (Web, PWA, Desktop & Mobile).",
    "VERSION": "1.0.0",
}

# Documentation OpenAPI / Swagger désactivée par défaut hors DEBUG
ENABLE_API_DOCS = _env_bool("ENABLE_API_DOCS", default=DEBUG)

# CORS restreint explicitement aux origines autorisées (jamais '*' avec credentials)
_DEV_CORS_ORIGINS = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "capacitor://localhost",
    "tauri://localhost",
]
CORS_ALLOWED_ORIGINS = _env_list(
    "CORS_ALLOWED_ORIGINS",
    _DEV_CORS_ORIGINS if DEBUG else _PROD_DEFAULT_ORIGINS,
)
if "*" in CORS_ALLOWED_ORIGINS:
    raise ImproperlyConfigured(
        "CORS_ALLOWED_ORIGINS ne peut pas contenir '*' lorsque CORS_ALLOW_CREDENTIALS est activé."
    )
CORS_ALLOW_CREDENTIALS = True
CORS_ALLOW_HEADERS = [
    *default_headers,
    "x-company-id",
    "x-csrftoken",
    "x-idempotency-key",
    "x-requested-with",
]
CSRF_TRUSTED_ORIGINS = _env_list(
    "CSRF_TRUSTED_ORIGINS",
    ["http://localhost:3000", "http://127.0.0.1:3000"] if DEBUG else _PROD_DEFAULT_ORIGINS,
)

# Sécurité HTTPS / cookies / proxy (activée par défaut en production, surchargeable par variables d'environnement)
USE_HTTPS = _env_bool("DJANGO_USE_HTTPS", default=not DEBUG)
USE_X_FORWARDED_HOST = _env_bool("USE_X_FORWARDED_HOST", default=True)
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_SSL_REDIRECT = _env_bool("SECURE_SSL_REDIRECT", default=USE_HTTPS)
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SECURE = _env_bool("SESSION_COOKIE_SECURE", default=USE_HTTPS)
SESSION_COOKIE_SAMESITE = (os.environ.get("SESSION_COOKIE_SAMESITE") or "Lax").strip()
CSRF_COOKIE_SECURE = _env_bool("CSRF_COOKIE_SECURE", default=USE_HTTPS)
CSRF_COOKIE_SAMESITE = (os.environ.get("CSRF_COOKIE_SAMESITE") or "Lax").strip()
CSRF_COOKIE_HTTPONLY = _env_bool("CSRF_COOKIE_HTTPONLY", default=False)
SECURE_HSTS_SECONDS = int(
    os.environ.get("SECURE_HSTS_SECONDS", "31536000" if USE_HTTPS else "0") or "0"
)
SECURE_HSTS_INCLUDE_SUBDOMAINS = _env_bool("SECURE_HSTS_INCLUDE_SUBDOMAINS", default=USE_HTTPS)
SECURE_HSTS_PRELOAD = _env_bool("SECURE_HSTS_PRELOAD", default=False)
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = (os.environ.get("SECURE_REFERRER_POLICY") or "same-origin").strip()
X_FRAME_OPTIONS = (os.environ.get("X_FRAME_OPTIONS") or "DENY").strip()

# Cookies HttpOnly JWT pour persister la session web après rechargement (F5) sans localStorage
JWT_AUTH_COOKIE = (os.environ.get("JWT_AUTH_COOKIE") or "cl_access").strip()
JWT_AUTH_REFRESH_COOKIE = (os.environ.get("JWT_AUTH_REFRESH_COOKIE") or "cl_refresh").strip()
JWT_COOKIE_SECURE = _env_bool("JWT_COOKIE_SECURE", default=SESSION_COOKIE_SECURE)
JWT_COOKIE_SAMESITE = (os.environ.get("JWT_COOKIE_SAMESITE") or "Lax").strip()
JWT_COOKIE_DOMAIN = (os.environ.get("JWT_COOKIE_DOMAIN") or "").strip() or None

GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID") or os.environ.get("GOOGLE_OAUTH_CLIENT_ID", "")
GOOGLE_OAUTH_CLIENT_ID = GOOGLE_CLIENT_ID
GOOGLE_CLIENT_SECRET = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
GOOGLE_OAUTH_REDIRECT_URI = os.environ.get("GOOGLE_OAUTH_REDIRECT_URI", "").strip()

# Authentification par téléphone & codes OTP SMS (E.164 international)
DEFAULT_PHONE_REGION = (os.environ.get("DEFAULT_PHONE_REGION") or "").strip().upper()
DEFAULT_PLATFORM_CURRENCY = (os.environ.get("DEFAULT_PLATFORM_CURRENCY") or "USD").strip().upper()
SMS_SENDER_ROUTING = os.environ.get("SMS_SENDER_ROUTING", "").strip()
SMS_PROVIDER = (os.environ.get("SMS_PROVIDER") or ("console" if DEBUG else "")).strip().lower()
OTP_HMAC_SECRET = os.environ.get("OTP_HMAC_SECRET") or SECRET_KEY
OTP_TTL_SECONDS = int(os.environ.get("OTP_TTL_SECONDS", "300"))
OTP_MAX_ATTEMPTS = int(os.environ.get("OTP_MAX_ATTEMPTS", "5"))
OTP_RESEND_COOLDOWN_SECONDS = int(os.environ.get("OTP_RESEND_COOLDOWN_SECONDS", "60"))
SMS_RATE_LIMIT_PHONE_15M = int(os.environ.get("SMS_RATE_LIMIT_PHONE_15M", "5"))
SMS_RATE_LIMIT_IP_15M = int(os.environ.get("SMS_RATE_LIMIT_IP_15M", "10"))
AUTH_RATE_LIMIT_IP_15M = int(os.environ.get("AUTH_RATE_LIMIT_IP_15M", "20"))
AUTH_RATE_LIMIT_IDENT_15M = int(os.environ.get("AUTH_RATE_LIMIT_IDENT_15M", "10"))

TWILIO_ACCOUNT_SID = os.environ.get("TWILIO_ACCOUNT_SID", "").strip()
TWILIO_AUTH_TOKEN = os.environ.get("TWILIO_AUTH_TOKEN", "").strip()
TWILIO_FROM_NUMBER = os.environ.get("TWILIO_FROM_NUMBER", "").strip()

VONAGE_API_KEY = os.environ.get("VONAGE_API_KEY", "").strip()
VONAGE_API_SECRET = os.environ.get("VONAGE_API_SECRET", "").strip()
VONAGE_FROM_NAME = os.environ.get("VONAGE_FROM_NAME", "ClairLivre").strip()

SMS_WEBHOOK_URL = os.environ.get("SMS_WEBHOOK_URL", "").strip()
SMS_WEBHOOK_BEARER_TOKEN = os.environ.get("SMS_WEBHOOK_BEARER_TOKEN", "").strip()

# Envoi d'e-mails transactionnels (réinitialisation de mot de passe, notifications)
EMAIL_HOST = os.environ.get("EMAIL_HOST", "").strip()
EMAIL_PORT = int(os.environ.get("EMAIL_PORT", "587") or "587")
EMAIL_HOST_USER = os.environ.get("EMAIL_HOST_USER", "").strip()
EMAIL_HOST_PASSWORD = os.environ.get("EMAIL_HOST_PASSWORD", "").strip()
EMAIL_USE_TLS = _env_bool("EMAIL_USE_TLS", default=True)
EMAIL_USE_SSL = _env_bool("EMAIL_USE_SSL", default=False)
DEFAULT_FROM_EMAIL = os.environ.get("DEFAULT_FROM_EMAIL", "ClairLivre <noreply@clairlivre.local>").strip()
EMAIL_BACKEND = os.environ.get(
    "EMAIL_BACKEND",
    "django.core.mail.backends.smtp.EmailBackend"
    if EMAIL_HOST
    else ("django.core.mail.backends.console.EmailBackend" if DEBUG else "django.core.mail.backends.smtp.EmailBackend"),
)
PASSWORD_RESET_TTL_SECONDS = int(os.environ.get("PASSWORD_RESET_TTL_SECONDS", "900") or "900")
PUBLIC_APP_URL = (
    os.environ.get("PUBLIC_APP_URL")
    or ("http://127.0.0.1:3000" if DEBUG else "https://www.clairlivre.com")
).strip().rstrip("/")
REQUIRE_EMAIL_VERIFICATION = _env_bool("REQUIRE_EMAIL_VERIFICATION", default=False)
EMAIL_VERIFICATION_TTL_SECONDS = max(
    300, int(os.environ.get("EMAIL_VERIFICATION_TTL_SECONDS", "86400") or "86400")
)
EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS = max(
    15, int(os.environ.get("EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS", "60") or "60")
)
CONTACT_NOTIFICATION_EMAIL = os.environ.get("CONTACT_NOTIFICATION_EMAIL", "").strip()
CONTACT_RATE_LIMIT_IP_15M = int(os.environ.get("CONTACT_RATE_LIMIT_IP_15M", "10") or "10")

# Forfaits, abonnements & passerelle de paiement (aucun tarif fictif en dur)
CLAIRLIVRE_PRO_MONTHLY_PRICE_CENTS = max(0, int(os.environ.get("CLAIRLIVRE_PRO_MONTHLY_PRICE_CENTS", "0") or "0"))
CLAIRLIVRE_PRO_ANNUAL_PRICE_CENTS = max(0, int(os.environ.get("CLAIRLIVRE_PRO_ANNUAL_PRICE_CENTS", "0") or "0"))
PAYMENT_GATEWAY = (
    os.environ.get("PAYMENT_GATEWAY", "").strip()
    or os.environ.get("PAYMENT_GATEWAY_DEFAULT", "").strip()
    or "non_configuree"
).lower()
PAYMENT_WEBHOOK_SECRET = os.environ.get("PAYMENT_WEBHOOK_SECRET", "").strip()
PAYMENT_CHECKOUT_BASE_URL = os.environ.get("PAYMENT_CHECKOUT_BASE_URL", "").strip()
ALLOW_DEV_PAYMENT_SIMULATION = _env_bool("ALLOW_DEV_PAYMENT_SIMULATION", default=DEBUG) and DEBUG

# Passerelles en ligne SaaS (Stripe Payment Element & PayPal Orders v2)
STRIPE_SECRET_KEY = os.environ.get("STRIPE_SECRET_KEY", "").strip()
STRIPE_PUBLISHABLE_KEY = os.environ.get("STRIPE_PUBLISHABLE_KEY", "").strip()
STRIPE_WEBHOOK_SECRET = os.environ.get("STRIPE_WEBHOOK_SECRET", "").strip()
PAYPAL_CLIENT_ID = os.environ.get("PAYPAL_CLIENT_ID", "").strip()
PAYPAL_CLIENT_SECRET = os.environ.get("PAYPAL_CLIENT_SECRET", "").strip()
PAYPAL_WEBHOOK_ID = os.environ.get("PAYPAL_WEBHOOK_ID", "").strip()
PAYPAL_ENV = (os.environ.get("PAYPAL_ENV") or ("sandbox" if DEBUG else "live")).strip().lower()
if PAYPAL_ENV not in {"sandbox", "live"}:
    PAYPAL_ENV = "sandbox" if DEBUG else "live"
ONLINE_PAYMENT_SUPPORTED_CURRENCIES = [
    c.upper()
    for c in _env_list("ONLINE_PAYMENT_SUPPORTED_CURRENCIES", ["USD"])
    if len(c.strip()) == 3
] or ["USD"]

# Assistant IA comptable Gemini (clé strictement côté serveur)
GEMINI_API_KEY = (
    os.environ.get("GEMINI_API_KEY")
    or os.environ.get("GOOGLE_API_KEY")
    or ""
).strip()
GEMINI_MODEL_ASSISTANT = (os.environ.get("GEMINI_MODEL_ASSISTANT") or "gemini-4-hydrogen").strip()

# Connexion démo rapide (/api/v1/auth/connexion-rapide/) — strictement opt-in et désactivée hors DEBUG
ALLOW_DEMO_QUICK_LOGIN = _env_bool("ALLOW_DEMO_QUICK_LOGIN", default=False) and DEBUG

# Flux bancaire simulé dans les snapshots — désactivé hors DEBUG
ALLOW_SIMULATED_BANK_FEED = _env_bool("ALLOW_SIMULATED_BANK_FEED", default=False) and DEBUG

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "standard": {
            "format": "%(asctime)s %(levelname)s [%(name)s]: %(message)s",
        },
    },
    "handlers": {
        "console": {
            "class": "logging.StreamHandler",
            "stream": "ext://sys.stderr",
            "formatter": "standard",
        },
    },
    "loggers": {
        "clairlivre": {
            "handlers": ["console"],
            "level": "DEBUG" if DEBUG else "INFO",
            "propagate": False,
        },
    },
}

