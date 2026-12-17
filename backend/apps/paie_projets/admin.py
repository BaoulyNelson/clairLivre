"""Interface Django Admin en lecture seule stricte (isolation comptable SaaS) pour la paie et les projets."""
from django.contrib import admin
from apps.noyau.admin_isolation import LectureSeuleTenantAdmin, LectureSeuleTenantInline
from .models import (
    BulletinPaie,
    CyclePaie,
    DemandeConge,
    Employe,
    Projet,
    SaisieTemps,
    TacheInterne,
    TacheProjet,
)


class BulletinPaieInline(LectureSeuleTenantInline):
    model = BulletinPaie
    fields = ("employee", "employee_name", "gross_salary_cents", "ona_employee_cents", "iri_tax_cents", "net_payable_cents", "status")


class TacheProjetInline(LectureSeuleTenantInline):
    model = TacheProjet
    fields = ("title", "assignee_name", "estimated_hours", "logged_hours", "status")


@admin.register(Employe)
class EmployeAdmin(LectureSeuleTenantAdmin):
    list_display = ("code", "first_name", "last_name", "entreprise", "role_title", "department", "contract_type", "base_salary_cents", "is_active")
    list_filter = ("contract_type", "payment_method", "department", "is_active")
    search_fields = ("code", "first_name", "last_name", "email", "nif", "cin", "entreprise__name")


@admin.register(CyclePaie)
class CyclePaieAdmin(LectureSeuleTenantAdmin):
    list_display = ("period_label", "entreprise", "pay_date", "total_gross_cents", "total_net_cents", "total_employer_cost_cents", "status")
    list_filter = ("status",)
    search_fields = ("period_label", "entreprise__name")
    inlines = [BulletinPaieInline]


@admin.register(BulletinPaie)
class BulletinPaieAdmin(LectureSeuleTenantAdmin):
    list_display = ("employee_name", "period_label", "gross_salary_cents", "ona_employee_cents", "iri_tax_cents", "net_payable_cents", "status")
    list_filter = ("status",)
    search_fields = ("employee_name", "period_label")


@admin.register(DemandeConge)
class DemandeCongeAdmin(LectureSeuleTenantAdmin):
    list_display = ("employee", "entreprise", "type", "start_date", "end_date", "days_count", "status")
    list_filter = ("type", "status")
    search_fields = ("employee__first_name", "employee__last_name", "reason", "entreprise__name")


@admin.register(Projet)
class ProjetAdmin(LectureSeuleTenantAdmin):
    list_display = ("code", "name", "entreprise", "start_date", "end_date", "budget_revenue_cents", "progress_percent", "status")
    list_filter = ("status",)
    search_fields = ("code", "name", "entreprise__name")
    inlines = [TacheProjetInline]


@admin.register(TacheProjet)
class TacheProjetAdmin(LectureSeuleTenantAdmin):
    list_display = ("title", "project", "assignee_name", "estimated_hours", "logged_hours", "status")
    list_filter = ("status",)
    search_fields = ("title", "assignee_name", "project__name")


@admin.register(SaisieTemps)
class SaisieTempsAdmin(LectureSeuleTenantAdmin):
    list_display = ("date", "entreprise", "project", "employee", "hours", "hourly_rate_cents", "is_billable", "is_billed")
    list_filter = ("is_billable", "is_billed")
    search_fields = ("description", "project__name", "employee__first_name", "employee__last_name", "entreprise__name")


@admin.register(TacheInterne)
class TacheInterneAdmin(LectureSeuleTenantAdmin):
    list_display = ("title", "entreprise", "assignee_name", "priority", "due_date", "status")
    list_filter = ("status", "priority", "linked_type")
    search_fields = ("title", "description", "assignee_name", "entreprise__name")
