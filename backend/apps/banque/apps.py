from django.apps import AppConfig


class BanqueConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.banque"
    verbose_name = "Comptes bancaires, flux, règles & rapprochement"
