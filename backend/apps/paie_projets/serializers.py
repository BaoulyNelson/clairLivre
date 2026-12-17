from decimal import Decimal
from django.db import transaction
from rest_framework import serializers

from apps.banque.models import CompteBancaire
from apps.noyau.validators import (
    obtenir_entreprise_contexte,
    valider_appartenance_entreprise,
    valider_uuid_appartenance,
)
from apps.ventes.models import Client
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
from .services_paie import AVERTISSEMENT_REGLES_PAIE, calculer_montants_bulletin_paie


class EmployeSerializer(serializers.ModelSerializer):
    class Meta:
        model = Employe
        fields = "__all__"
        read_only_fields = ["entreprise"]

    def validate(self, attrs: dict) -> dict:
        if attrs.get("base_salary_cents", 0) < 0:
            raise serializers.ValidationError({"base_salary_cents": "Le salaire de base ne peut pas être négatif."})
        if attrs.get("transport_allowance_cents", 0) < 0:
            raise serializers.ValidationError({"transport_allowance_cents": "L'indemnité ne peut pas être négative."})
        if attrs.get("leave_balance_days", Decimal("0")) < 0:
            raise serializers.ValidationError({"leave_balance_days": "Le solde de congés ne peut pas être négatif."})
        return attrs


class BulletinPaieSerializer(serializers.ModelSerializer):
    period_label = serializers.CharField(max_length=80, required=False, allow_blank=True, default="")
    base_salary_cents = serializers.IntegerField(required=False)
    overtime_cents = serializers.IntegerField(required=False, default=0)
    bonus_cents = serializers.IntegerField(required=False, default=0)
    allowance_cents = serializers.IntegerField(required=False)
    other_deductions_cents = serializers.IntegerField(required=False, default=0)
    tax_disclaimer = serializers.SerializerMethodField()

    class Meta:
        model = BulletinPaie
        fields = [
            "id",
            "employee",
            "employee_name",
            "period_label",
            "base_salary_cents",
            "overtime_cents",
            "bonus_cents",
            "allowance_cents",
            "gross_salary_cents",
            "ona_employee_cents",
            "iri_tax_cents",
            "other_deductions_cents",
            "net_payable_cents",
            "ona_employer_cents",
            "ofatma_employer_cents",
            "total_employer_cost_cents",
            "status",
            "tax_disclaimer",
        ]
        read_only_fields = [
            "id",
            "employee_name",
            "gross_salary_cents",
            "ona_employee_cents",
            "iri_tax_cents",
            "net_payable_cents",
            "ona_employer_cents",
            "ofatma_employer_cents",
            "total_employer_cost_cents",
            "status",
        ]

    def to_internal_value(self, data):
        if isinstance(data, dict) and "status" in data:
            if data.get("status") != BulletinPaie.Statut.CALCULE:
                raise serializers.ValidationError(
                    {"status": "Le statut du bulletin est contrôlé par le serveur et ne peut pas être falsifié."}
                )
        return super().to_internal_value(data)

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        employe = attrs.get("employee")
        valider_appartenance_entreprise(employe, entreprise, "employee", "L'employé")

        if "base_salary_cents" in attrs:
            if attrs["base_salary_cents"] < 0:
                raise serializers.ValidationError({"base_salary_cents": "Le salaire de base ne peut pas être négatif."})
            if employe and attrs["base_salary_cents"] != employe.base_salary_cents:
                raise serializers.ValidationError(
                    {"base_salary_cents": "Le salaire de base saisi ne correspond pas à la fiche employé."}
                )
            base_cents = attrs["base_salary_cents"]
        else:
            base_cents = employe.base_salary_cents if employe else 0

        if "allowance_cents" in attrs:
            if attrs["allowance_cents"] < 0:
                raise serializers.ValidationError({"allowance_cents": "L'indemnité ne peut pas être négative."})
            if employe and attrs["allowance_cents"] != employe.transport_allowance_cents:
                raise serializers.ValidationError(
                    {"allowance_cents": "L'indemnité saisie ne correspond pas à la fiche employé."}
                )
            allowance_cents = attrs["allowance_cents"]
        else:
            allowance_cents = employe.transport_allowance_cents if employe else 0

        overtime_cents = attrs.get("overtime_cents", 0)
        bonus_cents = attrs.get("bonus_cents", 0)
        other_deductions_cents = attrs.get("other_deductions_cents", 0)

        for nom, val in (
            ("overtime_cents", overtime_cents),
            ("bonus_cents", bonus_cents),
            ("other_deductions_cents", other_deductions_cents),
        ):
            if val < 0:
                raise serializers.ValidationError({nom: "Les montants de paie ne peuvent pas être négatifs."})

        try:
            calcul = calculer_montants_bulletin_paie(
                base_salary_cents=base_cents,
                overtime_cents=overtime_cents,
                bonus_cents=bonus_cents,
                allowance_cents=allowance_cents,
                other_deductions_cents=other_deductions_cents,
                country_pack_code=entreprise.country_pack_code or "HT_PCGH",
                base_currency=entreprise.primary_currency or "HTG",
            )
        except ValueError as exc:
            raise serializers.ValidationError(str(exc)) from exc

        calcul.pop("tax_disclaimer", None)
        attrs.update(calcul)
        if employe:
            attrs["employee_name"] = f"{employe.first_name} {employe.last_name}".strip()
        attrs["status"] = BulletinPaie.Statut.CALCULE
        return attrs

    def get_tax_disclaimer(self, _instance):
        return AVERTISSEMENT_REGLES_PAIE


class CyclePaieSerializer(serializers.ModelSerializer):
    payslips = BulletinPaieSerializer(many=True, required=False)

    class Meta:
        model = CyclePaie
        fields = "__all__"
        read_only_fields = [
            "entreprise",
            "created_at",
            "status",
            "total_gross_cents",
            "total_net_cents",
            "total_employer_cost_cents",
            "journal_entry_id",
        ]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        if self.instance is not None:
            if self.instance.status in {CyclePaie.Statut.VALIDE, CyclePaie.Statut.PAYE}:
                raise serializers.ValidationError(
                    "Ce cycle de paie est déjà validé ou payé et verrouillé ; utilisez une extourne comptable."
                )
            if "status" in self.initial_data and self.initial_data.get("status") != self.instance.status:
                raise serializers.ValidationError(
                    {"status": "La transition du statut d'un cycle de paie doit passer par les actions dédiées (valider / payer)."}
                )
        else:
            if "status" in self.initial_data and self.initial_data.get("status") != CyclePaie.Statut.BROUILLON:
                raise serializers.ValidationError(
                    {"status": "Un cycle de paie doit être créé en statut « brouillon » puis validé via l'action dédiée."}
                )

        if "journal_entry_id" in self.initial_data:
            courant = str(self.instance.journal_entry_id or "") if self.instance else ""
            if self.initial_data.get("journal_entry_id") not in (None, "", courant):
                raise serializers.ValidationError(
                    {"journal_entry_id": "La référence d'écriture comptable ne peut pas être modifiée directement."}
                )

        valider_uuid_appartenance(CompteBancaire, attrs.get("bank_account_id"), entreprise, "bank_account_id", "Le compte bancaire")

        start_date = attrs.get("start_date", getattr(self.instance, "start_date", None))
        end_date = attrs.get("end_date", getattr(self.instance, "end_date", None))
        if start_date and end_date and end_date < start_date:
            raise serializers.ValidationError({"end_date": "La date de fin du cycle doit être postérieure à la date de début."})

        bulletins = attrs.get("payslips")
        if bulletins is not None:
            vus = set()
            for b in bulletins:
                emp = b.get("employee")
                if emp and emp.id in vus:
                    raise serializers.ValidationError({"payslips": f"Employé {emp} présent en double dans ce cycle."})
                if emp:
                    vus.add(emp.id)

        return attrs

    def _recalculer_et_sauver_totaux(self, cycle: CyclePaie):
        bulletins_enregistres = list(cycle.payslips.all())
        cycle.total_gross_cents = sum(b.gross_salary_cents for b in bulletins_enregistres)
        cycle.total_net_cents = sum(b.net_payable_cents for b in bulletins_enregistres)
        cycle.total_employer_cost_cents = sum(b.total_employer_cost_cents for b in bulletins_enregistres)
        cycle.save(update_fields=["total_gross_cents", "total_net_cents", "total_employer_cost_cents"])

    @transaction.atomic
    def create(self, validated_data):
        bulletins = validated_data.pop("payslips", [])
        validated_data["status"] = CyclePaie.Statut.BROUILLON
        validated_data["total_gross_cents"] = 0
        validated_data["total_net_cents"] = 0
        validated_data["total_employer_cost_cents"] = 0
        validated_data["journal_entry_id"] = None
        cycle = CyclePaie.objects.create(**validated_data)
        for bulletin in bulletins:
            data_b = dict(bulletin)
            if not data_b.get("period_label"):
                data_b["period_label"] = cycle.period_label
            BulletinPaie.objects.create(pay_run=cycle, **data_b)
        self._recalculer_et_sauver_totaux(cycle)
        return cycle

    @transaction.atomic
    def update(self, instance, validated_data):
        bulletins = validated_data.pop("payslips", None)
        for attr, valeur in validated_data.items():
            setattr(instance, attr, valeur)
        instance.save()
        if bulletins is not None:
            instance.payslips.all().delete()
            for bulletin in bulletins:
                data_b = dict(bulletin)
                if not data_b.get("period_label"):
                    data_b["period_label"] = instance.period_label
                BulletinPaie.objects.create(pay_run=instance, **data_b)
        self._recalculer_et_sauver_totaux(instance)
        return instance


class DemandeCongeSerializer(serializers.ModelSerializer):
    class Meta:
        model = DemandeConge
        fields = "__all__"
        read_only_fields = ["entreprise", "status", "created_at"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        if self.instance is not None:
            if self.instance.status in {DemandeConge.Statut.APPROUVE, DemandeConge.Statut.REFUSE}:
                raise serializers.ValidationError("Cette demande de congé est déjà décidée et verrouillée.")
            if "status" in self.initial_data and self.initial_data.get("status") != self.instance.status:
                raise serializers.ValidationError({"status": "La décision de congé doit passer par les actions approuver / refuser."})
        elif "status" in self.initial_data and self.initial_data.get("status") != DemandeConge.Statut.EN_ATTENTE:
            raise serializers.ValidationError({"status": "Une demande de congé doit être créée en statut « en_attente »."})

        employee = attrs.get("employee", getattr(self.instance, "employee", None))
        valider_appartenance_entreprise(employee, entreprise, "employee", "L'employé")

        start_date = attrs.get("start_date", getattr(self.instance, "start_date", None))
        end_date = attrs.get("end_date", getattr(self.instance, "end_date", None))
        if start_date and end_date and end_date < start_date:
            raise serializers.ValidationError({"end_date": "La date de fin doit être postérieure ou égale à la date de début."})

        days_count = attrs.get("days_count", getattr(self.instance, "days_count", None))
        if days_count is not None and days_count <= 0:
            raise serializers.ValidationError({"days_count": "Le nombre de jours doit être strictement positif."})
        return attrs


class TacheProjetSerializer(serializers.ModelSerializer):
    class Meta:
        model = TacheProjet
        fields = [
            "id",
            "title",
            "assignee_name",
            "estimated_hours",
            "logged_hours",
            "status",
        ]

    def validate(self, attrs: dict) -> dict:
        if attrs.get("estimated_hours", Decimal("0")) < 0 or attrs.get("logged_hours", Decimal("0")) < 0:
            raise serializers.ValidationError("Les heures estimées ou saisies ne peuvent pas être négatives.")
        return attrs


class ProjetSerializer(serializers.ModelSerializer):
    tasks = TacheProjetSerializer(many=True, required=False)

    class Meta:
        model = Projet
        fields = "__all__"
        read_only_fields = ["entreprise", "created_at"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        customer_id = attrs.get("customer_id", getattr(self.instance, "customer_id", None))
        valider_uuid_appartenance(Client, customer_id, entreprise, "customer_id", "Le client du projet")

        for champ in ("budget_revenue_cents", "budget_cost_cents", "hourly_rate_cents"):
            if attrs.get(champ, 0) < 0:
                raise serializers.ValidationError({champ: "Les montants du projet ne peuvent pas être négatifs."})

        progress = attrs.get("progress_percent", getattr(self.instance, "progress_percent", 0))
        if progress < 0 or progress > 100:
            raise serializers.ValidationError({"progress_percent": "La progression doit être comprise entre 0 et 100 %."})

        start_date = attrs.get("start_date", getattr(self.instance, "start_date", None))
        end_date = attrs.get("end_date", getattr(self.instance, "end_date", None))
        if start_date and end_date and end_date < start_date:
            raise serializers.ValidationError({"end_date": "La date de fin du projet doit être postérieure ou égale au début."})
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        taches = validated_data.pop("tasks", [])
        projet = Projet.objects.create(**validated_data)
        for tache in taches:
            TacheProjet.objects.create(project=projet, **tache)
        return projet

    @transaction.atomic
    def update(self, instance, validated_data):
        taches = validated_data.pop("tasks", None)
        for attr, valeur in validated_data.items():
            setattr(instance, attr, valeur)
        instance.save()
        if taches is not None:
            instance.tasks.all().delete()
            for tache in taches:
                TacheProjet.objects.create(project=instance, **tache)
        return instance


class SaisieTempsSerializer(serializers.ModelSerializer):
    class Meta:
        model = SaisieTemps
        fields = "__all__"
        read_only_fields = ["entreprise", "is_billed", "invoice_id", "created_at"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        if self.instance is not None and self.instance.is_billed:
            raise serializers.ValidationError("Cette saisie d'heures a déjà été facturée et est verrouillée.")

        if "is_billed" in self.initial_data and bool(self.initial_data.get("is_billed")) and not getattr(self.instance, "is_billed", False):
            raise serializers.ValidationError({"is_billed": "Le statut de facturation est géré exclusivement lors de la facturation du projet."})
        if "invoice_id" in self.initial_data and self.initial_data.get("invoice_id") not in (None, "", str(getattr(self.instance, "invoice_id", "") or "")):
            raise serializers.ValidationError({"invoice_id": "La référence de facture ne peut pas être modifiée directement."})

        project = attrs.get("project", getattr(self.instance, "project", None))
        employee = attrs.get("employee", getattr(self.instance, "employee", None))
        valider_appartenance_entreprise(project, entreprise, "project", "Le projet")
        valider_appartenance_entreprise(employee, entreprise, "employee", "L'employé")

        task_id = attrs.get("task_id", getattr(self.instance, "task_id", None))
        if task_id is not None and project is not None:
            tache = TacheProjet.objects.filter(id=task_id, project=project, project__entreprise=entreprise).first()
            if tache is None:
                raise serializers.ValidationError(
                    {"task_id": "La tâche sélectionnée n'appartient pas au projet actif ou à cette entreprise."}
                )

        hours = attrs.get("hours", getattr(self.instance, "hours", None))
        if hours is not None and hours <= 0:
            raise serializers.ValidationError({"hours": "Le nombre d'heures doit être strictement positif."})
        rate = attrs.get("hourly_rate_cents", getattr(self.instance, "hourly_rate_cents", 0))
        if rate < 0:
            raise serializers.ValidationError({"hourly_rate_cents": "Le taux horaire ne peut pas être négatif."})

        return attrs


class TacheInterneSerializer(serializers.ModelSerializer):
    class Meta:
        model = TacheInterne
        fields = "__all__"
        read_only_fields = ["entreprise", "created_at"]
