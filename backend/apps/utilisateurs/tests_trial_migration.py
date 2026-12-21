import importlib
from datetime import timedelta
from types import SimpleNamespace

from django.apps import apps
from django.db import connection
from django.test import TestCase
from django.utils import timezone

from apps.noyau.models import (
    AbonnementEntreprise,
    Entreprise,
    PlanAbonnement,
    RegistreEmpreinteEssai,
)
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


class TrialConsumptionMigrationTests(TestCase):
    def test_paid_subscription_flags_are_cleared_but_real_trial_evidence_is_kept(self):
        paid_start = timezone.now() - timedelta(days=45)
        paid_owner = Utilisateur.objects.create_user(
            email="paid.owner@audit.test",
            password="PaidOwner!2026",
            full_name="Paid Owner",
            has_used_free_trial=True,
            free_trial_used_at=paid_start,
        )
        paid_company = Entreprise.objects.create(
            name="Paid company",
            primary_currency="USD",
        )
        MembreEntreprise.objects.create(
            utilisateur=paid_owner,
            entreprise=paid_company,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )

        trial_owner = Utilisateur.objects.create_user(
            email="trial.owner@audit.test",
            password="TrialOwner!2026",
            full_name="Trial Owner",
            has_used_free_trial=True,
            free_trial_used_at=paid_start,
        )
        trial_company = Entreprise.objects.create(
            name="Trial company",
            primary_currency="USD",
        )
        MembreEntreprise.objects.create(
            utilisateur=trial_owner,
            entreprise=trial_company,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )

        deleted_trial_owner = Utilisateur.objects.create_user(
            email="deleted.trial.owner@audit.test",
            password="DeletedTrial!2026",
            full_name="Deleted Trial Owner",
            has_used_free_trial=True,
            free_trial_used_at=paid_start,
        )
        plan = PlanAbonnement.objects.create(
            code="trial-migration-plan",
            name="Trial migration plan",
            currency="USD",
        )
        AbonnementEntreprise.objects.create(
            entreprise=paid_company,
            plan=plan,
            plan_code=plan.code,
            plan_name_snapshot=plan.name,
            status=AbonnementEntreprise.Statut.EXPIRE,
            modality=AbonnementEntreprise.Modalite.ACHAT,
            started_at=paid_start,
        )
        AbonnementEntreprise.objects.create(
            entreprise=trial_company,
            plan=plan,
            plan_code=plan.code,
            plan_name_snapshot=plan.name,
            status=AbonnementEntreprise.Statut.EXPIRE,
            modality=AbonnementEntreprise.Modalite.GRATUIT,
            trial_days_snapshot=7,
            trial_start_at=paid_start,
            trial_end_at=paid_start + timedelta(days=7),
            started_at=paid_start,
        )
        RegistreEmpreinteEssai.objects.create(
            fingerprint_hash="a" * 64,
            fingerprint_type=RegistreEmpreinteEssai.TypeEmpreinte.PROPRIETAIRE,
            source_user_id=str(deleted_trial_owner.id),
        )

        migration = importlib.import_module(
            "apps.utilisateurs.migrations.0009_corriger_flags_essai_abonnement_paye"
        )
        migration.corriger_flags_essai_abonnement_paye(
            apps,
            SimpleNamespace(connection=connection),
        )

        paid_owner.refresh_from_db()
        trial_owner.refresh_from_db()
        deleted_trial_owner.refresh_from_db()
        self.assertFalse(paid_owner.has_used_free_trial)
        self.assertIsNone(paid_owner.free_trial_used_at)
        self.assertTrue(trial_owner.has_used_free_trial)
        self.assertTrue(deleted_trial_owner.has_used_free_trial)
