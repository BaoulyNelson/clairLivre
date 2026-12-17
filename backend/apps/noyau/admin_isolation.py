"""Mixins d'isolation comptable pour Django Admin (/clairLivre/).

Garantit que les modèles métier des entreprises clientes (factures, écritures,
clients, fournisseurs, transactions, documents, paie) sont strictement en lecture seule
avec permission explicite pour préserver le principe d'isolation comptable SaaS.
"""
from django.contrib import admin


class LectureSeuleTenantAdmin(admin.ModelAdmin):
    """Mode lecture seule strict sur les données métier des tenants dans Django Admin."""

    def get_readonly_fields(self, request, obj=None):
        champs = [f.name for f in self.model._meta.fields]
        m2m = [f.name for f in self.model._meta.many_to_many]
        return tuple(dict.fromkeys([*champs, *m2m]))

    def has_module_permission(self, request):
        return bool(request.user and request.user.is_active and request.user.is_superuser)

    def has_view_permission(self, request, obj=None):
        return bool(request.user and request.user.is_active and request.user.is_superuser)

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


class LectureSeuleTenantInline(admin.TabularInline):
    """Inline strictement en lecture seule pour les lignes de documents/écritures des tenants."""

    can_delete = False
    extra = 0
    max_num = 0

    def get_readonly_fields(self, request, obj=None):
        return tuple(f.name for f in self.model._meta.fields)

    def has_add_permission(self, request, obj=None):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

    def has_view_permission(self, request, obj=None):
        return bool(request.user and request.user.is_active and request.user.is_superuser)
