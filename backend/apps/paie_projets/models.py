"""Modèles paie & projets : employés, cycles ONA/OFATMA/IRI, congés, projets et saisies d'heures."""
import uuid
from django.db import models
from django.utils import timezone

from apps.noyau.models import ModeleEntreprise


class Employe(ModeleEntreprise):
    class TypeContrat(models.TextChoices):
        CDI = "CDI", "CDI"
        CDD = "CDD", "CDD"
        CONSULTANT = "Consultant", "Consultant"

    class ModePaiement(models.TextChoices):
        VIREMENT = "virement", "Virement bancaire"
        ESPECES = "especes", "Espèces"
        CHEQUE = "cheque", "Chèque"

    code = models.CharField(max_length=32)
    first_name = models.CharField(max_length=80)
    last_name = models.CharField(max_length=80)
    role_title = models.CharField(max_length=120)
    department = models.CharField(max_length=120, blank=True, default="Général")
    email = models.EmailField(blank=True, default="")
    phone = models.CharField(max_length=60, blank=True, default="")
    nif = models.CharField(max_length=60, blank=True, default="")
    cin = models.CharField(max_length=60, blank=True, default="")
    hire_date = models.DateField(default=timezone.localdate)
    contract_type = models.CharField(max_length=16, choices=TypeContrat.choices, default=TypeContrat.CDI)
    base_salary_cents = models.BigIntegerField(default=0)
    transport_allowance_cents = models.BigIntegerField(default=0)
    payment_method = models.CharField(max_length=16, choices=ModePaiement.choices, default=ModePaiement.VIREMENT)
    bank_account_info = models.CharField(max_length=140, blank=True, default="")
    leave_balance_days = models.DecimalField(max_digits=6, decimal_places=2, default=15)
    is_active = models.BooleanField(default=True)

    class Meta:
        unique_together = [("entreprise", "code")]
        ordering = ["last_name", "first_name"]

    def __str__(self) -> str:
        return f"{self.first_name} {self.last_name}"


class CyclePaie(ModeleEntreprise):
    class Statut(models.TextChoices):
        BROUILLON = "brouillon", "Brouillon"
        VALIDE = "validé", "Validé"
        PAYE = "payé", "Payé"

    period_label = models.CharField(max_length=80)
    pay_date = models.DateField(default=timezone.localdate)
    start_date = models.DateField()
    end_date = models.DateField()
    total_gross_cents = models.BigIntegerField(default=0)
    total_net_cents = models.BigIntegerField(default=0)
    total_employer_cost_cents = models.BigIntegerField(default=0)
    status = models.CharField(max_length=16, choices=Statut.choices, default=Statut.BROUILLON)
    bank_account_id = models.UUIDField(null=True, blank=True)
    journal_entry_id = models.UUIDField(null=True, blank=True)

    class Meta:
        ordering = ["-pay_date", "-created_at"]


class BulletinPaie(models.Model):
    class Statut(models.TextChoices):
        CALCULE = "calculé", "Calculé"
        PAYE = "payé", "Payé"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    pay_run = models.ForeignKey(CyclePaie, on_delete=models.CASCADE, related_name="payslips")
    employee = models.ForeignKey(Employe, on_delete=models.PROTECT, related_name="bulletins")
    employee_name = models.CharField(max_length=180)
    period_label = models.CharField(max_length=80)
    base_salary_cents = models.BigIntegerField(default=0)
    overtime_cents = models.BigIntegerField(default=0)
    bonus_cents = models.BigIntegerField(default=0)
    allowance_cents = models.BigIntegerField(default=0)
    gross_salary_cents = models.BigIntegerField(default=0)
    ona_employee_cents = models.BigIntegerField(default=0)
    iri_tax_cents = models.BigIntegerField(default=0)
    other_deductions_cents = models.BigIntegerField(default=0)
    net_payable_cents = models.BigIntegerField(default=0)
    ona_employer_cents = models.BigIntegerField(default=0)
    ofatma_employer_cents = models.BigIntegerField(default=0)
    total_employer_cost_cents = models.BigIntegerField(default=0)
    status = models.CharField(max_length=16, choices=Statut.choices, default=Statut.CALCULE)


class DemandeConge(ModeleEntreprise):
    class TypeConge(models.TextChoices):
        ANNUEL = "annuel", "Congé annuel"
        MALADIE = "maladie", "Maladie"
        SANS_SOLDE = "sans_solde", "Sans solde"
        MATERNITE = "maternite", "Maternité"

    class Statut(models.TextChoices):
        EN_ATTENTE = "en_attente", "En attente"
        APPROUVE = "approuvé", "Approuvé"
        REFUSE = "refusé", "Refusé"

    employee = models.ForeignKey(Employe, on_delete=models.CASCADE, related_name="demandes_conge")
    type = models.CharField(max_length=16, choices=TypeConge.choices, default=TypeConge.ANNUEL)
    start_date = models.DateField()
    end_date = models.DateField()
    days_count = models.DecimalField(max_digits=5, decimal_places=1)
    reason = models.TextField(blank=True, default="")
    status = models.CharField(max_length=16, choices=Statut.choices, default=Statut.EN_ATTENTE)

    class Meta:
        ordering = ["-start_date", "-created_at"]


class Projet(ModeleEntreprise):
    class Statut(models.TextChoices):
        ACTIF = "actif", "Actif"
        EN_PAUSE = "en_pause", "En pause"
        TERMINE = "terminé", "Terminé"

    code = models.CharField(max_length=32)
    name = models.CharField(max_length=180)
    customer_id = models.UUIDField()
    start_date = models.DateField(default=timezone.localdate)
    end_date = models.DateField(default=timezone.localdate)
    budget_revenue_cents = models.BigIntegerField(default=0)
    budget_cost_cents = models.BigIntegerField(default=0)
    hourly_rate_cents = models.BigIntegerField(default=0)
    status = models.CharField(max_length=16, choices=Statut.choices, default=Statut.ACTIF)
    progress_percent = models.PositiveSmallIntegerField(default=0)

    class Meta:
        unique_together = [("entreprise", "code")]
        ordering = ["-start_date", "name"]

    def __str__(self) -> str:
        return f"{self.code} - {self.name}"


class TacheProjet(models.Model):
    class Statut(models.TextChoices):
        A_FAIRE = "à_faire", "À faire"
        EN_COURS = "en_cours", "En cours"
        TERMINEE = "terminée", "Terminée"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Projet, on_delete=models.CASCADE, related_name="tasks")
    title = models.CharField(max_length=180)
    assignee_name = models.CharField(max_length=120, blank=True, default="")
    estimated_hours = models.DecimalField(max_digits=8, decimal_places=2, default=0)
    logged_hours = models.DecimalField(max_digits=8, decimal_places=2, default=0)
    status = models.CharField(max_length=16, choices=Statut.choices, default=Statut.A_FAIRE)


class SaisieTemps(ModeleEntreprise):
    project = models.ForeignKey(Projet, on_delete=models.CASCADE, related_name="saisies_temps")
    task_id = models.UUIDField(null=True, blank=True)
    employee = models.ForeignKey(Employe, on_delete=models.PROTECT, related_name="saisies_temps")
    date = models.DateField(default=timezone.localdate)
    hours = models.DecimalField(max_digits=6, decimal_places=2)
    hourly_rate_cents = models.BigIntegerField(default=0)
    description = models.CharField(max_length=255)
    is_billable = models.BooleanField(default=True)
    is_billed = models.BooleanField(default=False)
    invoice_id = models.UUIDField(null=True, blank=True)

    class Meta:
        ordering = ["-date", "-created_at"]


class TacheInterne(ModeleEntreprise):
    class Priorite(models.TextChoices):
        BASSE = "basse", "Basse"
        NORMALE = "normale", "Normale"
        HAUTE = "haute", "Haute"

    class TypeLien(models.TextChoices):
        CLIENT = "client", "Client"
        PROJET = "projet", "Projet"
        FACTURE = "facture", "Facture"
        GENERAL = "general", "Général"

    class Statut(models.TextChoices):
        A_FAIRE = "à_faire", "À faire"
        EN_COURS = "en_cours", "En cours"
        TERMINEE = "terminée", "Terminée"

    title = models.CharField(max_length=200)
    description = models.TextField(blank=True, default="")
    priority = models.CharField(max_length=12, choices=Priorite.choices, default=Priorite.NORMALE)
    due_date = models.DateField(default=timezone.localdate)
    assignee_name = models.CharField(max_length=140, blank=True, default="")
    linked_type = models.CharField(max_length=16, choices=TypeLien.choices, default=TypeLien.GENERAL)
    linked_label = models.CharField(max_length=160, blank=True, default="")
    status = models.CharField(max_length=16, choices=Statut.choices, default=Statut.A_FAIRE)

    class Meta:
        ordering = ["due_date", "-created_at"]

    def __str__(self) -> str:
        return f"{self.title} ({self.status})"
