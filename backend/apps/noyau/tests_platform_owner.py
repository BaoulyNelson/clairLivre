from datetime import timedelta
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase, APIClient

from apps.noyau.models import Entreprise, EspaceSnapshot, PlateformeConfig, PlanAbonnement
from apps.utilisateurs.models import MembreEntreprise, Utilisateur


@override_settings(ALLOWED_HOSTS=["localhost", "127.0.0.1", "testserver"])
class PlatformOwnerColumnTests(APITestCase):
    def setUp(self):
        self.entreprise = Entreprise.objects.create(name="Owner Test", primary_currency="USD")
        self.owner = Utilisateur.objects.create_user(
            email="owner.platform@audit.test",
            password="OwnerPlatform!2026",
            full_name="Owner Platform",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.owner,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )
        self.superuser = Utilisateur.objects.create_superuser(
            email="platform.owner@audit.test",
            password="PlatformOwner!2026",
            full_name="Platform Owner",
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.superuser)

    def test_overview_exposes_active_owner_for_company(self):
        response = self.client.get("/api/v1/noyau/plateforme-admin/apercu/")
        self.assertEqual(response.status_code, 200)
        company = next(c for c in response.data["companies"] if c["id"] == str(self.entreprise.id))
        self.assertEqual(company["ownerId"], str(self.owner.id))
        self.assertEqual(company["ownerName"], "Owner Platform")
        self.assertEqual(company["ownerEmail"], "owner.platform@audit.test")

    def test_overview_health_matches_frontend_contract(self):
        response = self.client.get("/api/v1/noyau/plateforme-admin/apercu/")

        self.assertEqual(response.status_code, 200)
        health = response.data["health"]
        self.assertEqual(health["status"], "ok")
        self.assertTrue(health["databaseEngine"])
        self.assertEqual(health["failedJobsCount"], health["queue"]["failedJobs"])
        self.assertEqual(health["unsentEmailsCount"], health["emails"]["unsentCount"])
        self.assertEqual(health["totalStorageBytes"], health["storage"]["totalUsedBytes"])
        self.assertTrue(health["recentErrorsCount"] >= 0)
        self.assertTrue(health["checkedAt"])
        self.assertTrue(all(integration.get("detail") for integration in health["integrations"]))

    def test_platform_default_trial_days_updates_free_plan(self):
        plan = PlanAbonnement.objects.create(
            code="gratuit_limite",
            name="Gratuit limité",
            currency="USD",
            trial_eligible=True,
            trial_duration_days=30,
            is_free=True,
        )

        response = self.client.patch(
            "/api/v1/noyau/plateforme/",
            {"defaultTrialDays": 45},
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["defaultTrialDays"], 45)
        plan.refresh_from_db()
        self.assertEqual(plan.trial_duration_days, 45)

    def test_existing_plans_sync_to_platform_defaults(self):
        PlateformeConfig.objects.create(default_currency="HTG", default_trial_days=7)
        plan_free = PlanAbonnement.objects.create(
            code="gratuit_limite",
            name="Gratuit limité",
            currency="USD",
            trial_eligible=True,
            trial_duration_days=30,
            is_free=True,
        )
        plan_pro = PlanAbonnement.objects.create(
            code="pro",
            name="Pro",
            currency="USD",
            monthly_price_cents=337500,
            annual_price_cents=4050000,
            trial_eligible=False,
            trial_duration_days=0,
            is_free=False,
        )

        from apps.noyau.services_abonnement import assurer_forfaits_par_defaut

        assurer_forfaits_par_defaut()

        plan_free.refresh_from_db()
        plan_pro.refresh_from_db()
        self.assertEqual(plan_free.trial_duration_days, 7)
        self.assertEqual(plan_free.currency, "HTG")
        self.assertEqual(plan_pro.currency, "HTG")
        self.assertEqual(plan_pro.monthly_price_cents, 337500)

    def test_platform_default_currency_updates_plan_currency_without_changing_paid_snapshots(self):
        from apps.noyau.models import AbonnementEntreprise

        plan = PlanAbonnement.objects.create(
            code="pro",
            name="Pro",
            currency="USD",
            monthly_price_cents=337500,
            annual_price_cents=4050000,
        )
        subscription = AbonnementEntreprise.objects.create(
            entreprise=self.entreprise,
            plan=plan,
            plan_code=plan.code,
            plan_name_snapshot=plan.name,
            status=AbonnementEntreprise.Statut.ACTIF,
            modality=AbonnementEntreprise.Modalite.ACHAT,
            billing_cycle=AbonnementEntreprise.Frequence.MENSUEL,
            unit_price_cents_snapshot=337500,
            currency_snapshot="USD",
        )

        response = self.client.patch(
            "/api/v1/noyau/plateforme/",
            {"defaultCurrency": "HTG"},
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        plan.refresh_from_db()
        subscription.refresh_from_db()
        self.assertEqual(plan.currency, "HTG")
        self.assertEqual(plan.monthly_price_cents, 337500)
        self.assertEqual(subscription.currency_snapshot, "USD")
        self.assertEqual(subscription.unit_price_cents_snapshot, 337500)

    def test_overview_exposes_company_logo(self):
        logo_data_url = "data:image/png;base64,dGVzdA=="
        self.entreprise.logo_data_url = logo_data_url
        self.entreprise.save(update_fields=["logo_data_url"])

        response = self.client.get("/api/v1/noyau/plateforme-admin/apercu/")

        self.assertEqual(response.status_code, 200)
        company = next(c for c in response.data["companies"] if c["id"] == str(self.entreprise.id))
        self.assertEqual(company["logoDataUrl"], logo_data_url)

    def test_overview_prefers_database_logo_over_snapshot(self):
        logo_database = "data:image/png;base64,ZGF0YWJhc2U="
        logo_snapshot = "data:image/png;base64,c25hcHNob3Q="
        self.entreprise.logo_data_url = logo_database
        self.entreprise.save(update_fields=["logo_data_url"])
        EspaceSnapshot.objects.create(
            payload={
                "companies": {
                    str(self.entreprise.id): {
                        "settings": {"logoDataUrl": logo_snapshot},
                    }
                }
            }
        )

        response = self.client.get("/api/v1/noyau/plateforme-admin/apercu/")

        self.assertEqual(response.status_code, 200)
        company = next(c for c in response.data["companies"] if c["id"] == str(self.entreprise.id))
        self.assertEqual(company["logoDataUrl"], logo_database)

    def test_overview_falls_back_to_company_logo_in_snapshot(self):
        logo_data_url = "data:image/png;base64,dGVzdA=="
        EspaceSnapshot.objects.create(
            payload={
                "companies": {
                    str(self.entreprise.id): {
                        "settings": {"logoDataUrl": logo_data_url},
                    }
                }
            }
        )

        response = self.client.get("/api/v1/noyau/plateforme-admin/apercu/")

        self.assertEqual(response.status_code, 200)
        company = next(c for c in response.data["companies"] if c["id"] == str(self.entreprise.id))
        self.assertEqual(company["logoDataUrl"], logo_data_url)

    def test_overview_exposes_user_avatar_and_snapshot_fallback(self):
        avatar_db = "data:image/png;base64,YXZhdGFyREI="
        avatar_snap = "data:image/png;base64,YXZhdGFyU25hcA=="
        self.superuser.avatar_data_url = avatar_db
        self.superuser.save(update_fields=["avatar_data_url"])
        EspaceSnapshot.objects.create(
            payload={
                "companies": {
                    str(self.entreprise.id): {
                        "users": [
                            {"id": str(self.owner.id), "email": self.owner.email, "avatarDataUrl": avatar_snap}
                        ]
                    }
                }
            }
        )

        response = self.client.get("/api/v1/noyau/plateforme-admin/apercu/")

        self.assertEqual(response.status_code, 200)
        su_data = next(u for u in response.data["users"] if u["id"] == str(self.superuser.id))
        owner_data = next(u for u in response.data["users"] if u["id"] == str(self.owner.id))
        self.assertEqual(su_data["avatarDataUrl"], avatar_db)
        self.assertEqual(owner_data["avatarDataUrl"], avatar_snap)

    def test_overview_exposes_google_picture_for_user_without_company(self):
        picture_url = "https://lh3.googleusercontent.com/a/google-profile"
        google_user = Utilisateur.objects.create_user(
            email="google.unattached@audit.test",
            password=None,
            full_name="Google Unattached",
            auth_provider=Utilisateur.FournisseurAuth.GOOGLE,
            google_picture_url=picture_url,
        )

        response = self.client.get("/api/v1/noyau/plateforme-admin/apercu/")

        self.assertEqual(response.status_code, 200)
        user_data = next(u for u in response.data["users"] if u["id"] == str(google_user.id))
        self.assertEqual(user_data["companiesCount"], 0)
        self.assertEqual(user_data["avatarDataUrl"], "")
        self.assertEqual(user_data["googlePictureUrl"], picture_url)

    def test_superuser_mon_profil_updates_db_snapshot_and_overview(self):
        avatar_su = "data:image/jpeg;base64,SU1BR0VTVVBFUg=="
        EspaceSnapshot.objects.create(payload={"companies": {}, "platformSuperusers": []})

        patch_res = self.client.patch(
            "/api/v1/noyau/plateforme-admin/mon-profil/",
            {"avatarDataUrl": avatar_su, "name": "Baouly NELSON"},
            format="json",
        )
        self.assertEqual(patch_res.status_code, 200)
        self.superuser.refresh_from_db()
        self.assertEqual(self.superuser.avatar_data_url, avatar_su)

        snap = EspaceSnapshot.objects.get(id=1)
        su_entries = snap.payload.get("platformSuperusers") or []
        self.assertEqual(su_entries[0].get("avatarDataUrl"), avatar_su)

        overview = self.client.get("/api/v1/noyau/plateforme-admin/apercu/")
        self.assertEqual(overview.status_code, 200)
        su_data = next(u for u in overview.data["users"] if u["id"] == str(self.superuser.id))
        self.assertEqual(su_data["avatarDataUrl"], avatar_su)

    def test_put_espace_syncs_company_logo_to_sql(self):
        owner_client = APIClient()
        owner_client.force_authenticate(user=self.owner)
        logo_data_url = "data:image/png;base64,TE9HT1RFU1Q="
        cid = str(self.entreprise.id)
        get_res = owner_client.get("/api/v1/noyau/espace/")
        self.assertEqual(get_res.status_code, 200)
        ws = get_res.data["workspace"]
        ws["companies"][cid]["settings"]["logoDataUrl"] = logo_data_url

        put_res = owner_client.put("/api/v1/noyau/espace/", {"workspace": ws}, format="json")
        self.assertEqual(put_res.status_code, 200)
        self.entreprise.refresh_from_db()
        self.assertEqual(self.entreprise.logo_data_url, logo_data_url)

        overview = self.client.get("/api/v1/noyau/plateforme-admin/apercu/")
        self.assertEqual(overview.status_code, 200)
        company = next(c for c in overview.data["companies"] if c["id"] == cid)
        self.assertEqual(company["logoDataUrl"], logo_data_url)

    def test_overview_orders_companies_and_users_chronologically_desc(self):
        now = timezone.now()
        older_company = Entreprise.objects.create(name="Alpha Ancienne", primary_currency="USD")
        newer_company = Entreprise.objects.create(name="Zeta Recente", primary_currency="USD")
        Entreprise.objects.filter(id=older_company.id).update(created_at=now - timedelta(days=5))
        Entreprise.objects.filter(id=self.entreprise.id).update(created_at=now - timedelta(days=2))
        Entreprise.objects.filter(id=newer_company.id).update(created_at=now)

        older_user = Utilisateur.objects.create_user(
            email="alpha.old@audit.test",
            password="AlphaOldUser!2026",
            full_name="Alpha Old",
        )
        newer_user = Utilisateur.objects.create_user(
            email="zeta.new@audit.test",
            password="ZetaNewUser!2026",
            full_name="Zeta New",
        )
        Utilisateur.objects.filter(id=older_user.id).update(date_joined=now - timedelta(days=6))
        Utilisateur.objects.filter(id=self.owner.id).update(date_joined=now - timedelta(days=3))
        Utilisateur.objects.filter(id=self.superuser.id).update(date_joined=now - timedelta(days=1))
        Utilisateur.objects.filter(id=newer_user.id).update(date_joined=now)

        response = self.client.get("/api/v1/noyau/plateforme-admin/apercu/")

        self.assertEqual(response.status_code, 200)
        company_ids = [c["id"] for c in response.data["companies"]]
        self.assertEqual(
            company_ids,
            [str(newer_company.id), str(self.entreprise.id), str(older_company.id)],
        )
        user_ids = [u["id"] for u in response.data["users"]]
        self.assertEqual(
            user_ids,
            [str(newer_user.id), str(self.superuser.id), str(self.owner.id), str(older_user.id)],
        )
        for u in response.data["users"]:
            self.assertIsNotNone(u.get("createdAt"))


@override_settings(ALLOWED_HOSTS=["localhost", "127.0.0.1", "testserver"])
class PlatformConsoleGovernanceTests(APITestCase):
    def setUp(self):
        self.entreprise = Entreprise.objects.create(name="Entreprise Test Gouvernance", primary_currency="USD")
        self.owner = Utilisateur.objects.create_user(
            email="owner.gov@audit.test",
            password="OwnerGov!2026",
            full_name="Proprietaire Gouvernance",
        )
        MembreEntreprise.objects.create(
            utilisateur=self.owner,
            entreprise=self.entreprise,
            role=MembreEntreprise.Role.PROPRIETAIRE,
            is_active=True,
        )
        self.superuser = Utilisateur.objects.create_superuser(
            email="super.gov@audit.test",
            password="SuperGov!2026",
            full_name="Super Gouvernance",
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.superuser)

    def test_strict_accounting_isolation_in_overview_csv_and_gdpr(self):
        EspaceSnapshot.objects.create(
            payload={
                "companies": {
                    str(self.entreprise.id): {
                        "settings": {"name": self.entreprise.name, "sector": "Commerce"},
                        "customers": [{"id": "c1", "name": "Client Confidentiel SA"}],
                        "vendors": [{"id": "v1", "name": "Fournisseur Secret"}],
                        "invoices": [{"id": "f1", "number": "FAC-CONF-999", "total": 98765}],
                        "entries": [{"id": "e1", "label": "Ecriture Confidentielle"}],
                        "bankTransactions": [{"id": "b1", "label": "Releve Bancaire Prive"}],
                    }
                }
            }
        )

        apercu = self.client.get("/api/v1/noyau/plateforme-admin/apercu/")
        self.assertEqual(apercu.status_code, 200)
        apercu_txt = str(apercu.data)
        for secret in ("Client Confidentiel", "Fournisseur Secret", "FAC-CONF-999", "Ecriture Confidentielle", "Releve Bancaire Prive"):
            self.assertNotIn(secret, apercu_txt)

        csv_res = self.client.get("/api/v1/noyau/plateforme-admin/entreprises/export-csv/")
        self.assertEqual(csv_res.status_code, 200)
        csv_txt = csv_res.content.decode("utf-8")
        for secret in ("Client Confidentiel", "Fournisseur Secret", "FAC-CONF-999", "Ecriture Confidentielle"):
            self.assertNotIn(secret, csv_txt)

        rgpd_res = self.client.post(
            "/api/v1/noyau/plateforme-admin/rgpd/",
            {"companyId": str(self.entreprise.id), "requestType": "export", "reason": "Audit isolation RGPD", "processNow": True},
            format="json",
        )
        self.assertEqual(rgpd_res.status_code, 201)
        self.assertNotIn("Client Confidentiel", str(rgpd_res.data))

    def test_orphan_company_flagged_and_ownership_invited_with_mandatory_reason(self):
        orphan = Entreprise.objects.create(name="Delimart Dikini", primary_currency="HTG")
        res = self.client.get("/api/v1/noyau/plateforme-admin/apercu/")
        self.assertEqual(res.status_code, 200)
        orphan_data = next(c for c in res.data["companies"] if c["id"] == str(orphan.id))
        codes = {a["code"] for a in orphan_data.get("anomalies", [])}
        self.assertIn("missing_owner", codes)
        self.assertIn("zero_members", codes)

        bad_invite = self.client.post(
            f"/api/v1/noyau/plateforme-admin/entreprises/{orphan.id}/proprietaire/",
            {"action": "invite", "email": "nouveau.proprio@audit.test", "reason": ""},
            format="json",
        )
        self.assertEqual(bad_invite.status_code, 400)

        good_invite = self.client.post(
            f"/api/v1/noyau/plateforme-admin/entreprises/{orphan.id}/proprietaire/",
            {"action": "invite", "email": "nouveau.proprio@audit.test", "reason": "Regularisation dossier orphelin"},
            format="json",
        )
        self.assertEqual(good_invite.status_code, 200)
        self.assertTrue(good_invite.data.get("inviteCode"))

    def test_subscription_manage_enforces_reason_trial_only_extension_and_paid_warning(self):
        from apps.noyau.models import AbonnementEntreprise, AuditPlateforme, PlanAbonnement

        plan_pro, _ = PlanAbonnement.objects.get_or_create(
            code="pro",
            defaults={
                "name": "Pro PME",
                "monthly_price_cents": 2900,
                "annual_price_cents": 29000,
                "currency": "USD",
                "trial_duration_days": 30,
            },
        )
        AbonnementEntreprise.objects.create(
            entreprise=self.entreprise,
            plan=plan_pro,
            plan_code=plan_pro.code,
            plan_name_snapshot=plan_pro.name,
            status=AbonnementEntreprise.Statut.EXPIRE,
            billing_cycle=AbonnementEntreprise.Frequence.MENSUEL,
        )

        url = f"/api/v1/noyau/plateforme-admin/entreprises/{self.entreprise.id}/abonnement/"
        # Motif obligatoire
        res_no_reason = self.client.patch(url, {"status": "gratuit", "reason": ""}, format="json")
        self.assertEqual(res_no_reason.status_code, 400)

        res_gratuit_non_autorise = self.client.patch(
            url,
            {"status": "gratuit", "reason": "Attribution gratuite"},
            format="json",
        )
        self.assertEqual(res_gratuit_non_autorise.status_code, 400)

        # Prolongation d'essai interdite hors statut essai
        res_bad_trial = self.client.patch(url, {"extendTrialDays": 14, "reason": "Extension test"}, format="json")
        self.assertEqual(res_bad_trial.status_code, 400)
        res_pro_trial = self.client.patch(
            url,
            {"status": "essai", "reason": "Tentative d'essai Pro"},
            format="json",
        )
        self.assertEqual(res_pro_trial.status_code, 400)

        # Passage en actif payant sans paiement valide requiert justification commerciale
        res_no_justif = self.client.patch(
            url, {"planCode": "pro", "status": "actif", "reason": "Activation simple"}, format="json"
        )
        self.assertEqual(res_no_justif.status_code, 400)

        res_ok = self.client.patch(
            url,
            {
                "planCode": "pro",
                "status": "actif",
                "commercialJustification": "Paiement reçu hors plateforme",
                "reason": "Virement verifie manuellement",
            },
            format="json",
        )
        self.assertEqual(res_ok.status_code, 200)
        self.assertEqual(res_ok.data["company"]["subscription"]["status"], "actif")
        self.assertTrue(AuditPlateforme.objects.filter(company_id=str(self.entreprise.id)).exists())

    def test_reactivating_limited_trial_uses_its_saved_expiry(self):
        from apps.noyau.models import AbonnementEntreprise
        from apps.noyau.services_abonnement import assurer_forfaits_par_defaut

        plan = next(plan for plan in assurer_forfaits_par_defaut() if plan.code == "gratuit_limite")
        now = timezone.now()
        trial_end = now + timedelta(days=1)
        subscription = AbonnementEntreprise.objects.create(
            entreprise=self.entreprise,
            plan=plan,
            plan_code=plan.code,
            plan_name_snapshot=plan.name,
            status=AbonnementEntreprise.Statut.SUSPENDU,
            modality=AbonnementEntreprise.Modalite.GRATUIT,
            billing_cycle=AbonnementEntreprise.Frequence.AUCUN,
            trial_days_snapshot=7,
            trial_start_at=now - timedelta(days=6),
            trial_end_at=trial_end,
            current_period_end=trial_end,
        )
        url = f"/api/v1/noyau/plateforme-admin/entreprises/{self.entreprise.id}/abonnement/"

        response_active_trial = self.client.patch(
            url,
            {"action": "reactivate", "reason": "Réactivation de l'essai"},
            format="json",
        )
        self.assertEqual(response_active_trial.status_code, 200)
        subscription.refresh_from_db()
        self.assertEqual(subscription.status, AbonnementEntreprise.Statut.ESSAI)

        response_suspend = self.client.patch(
            url,
            {"action": "suspend", "reason": "Suspension de contrôle"},
            format="json",
        )
        self.assertEqual(response_suspend.status_code, 200)
        subscription.trial_end_at = timezone.now() - timedelta(minutes=1)
        subscription.current_period_end = subscription.trial_end_at
        subscription.save(update_fields=["trial_end_at", "current_period_end"])

        response_expired_trial = self.client.patch(
            url,
            {"action": "reactivate", "reason": "Réactivation après échéance"},
            format="json",
        )
        self.assertEqual(response_expired_trial.status_code, 200)
        subscription.refresh_from_db()
        self.assertEqual(subscription.status, AbonnementEntreprise.Statut.EXPIRE)

    def test_platform_subscription_initialization_uses_configured_free_trial(self):
        from apps.noyau.models import AbonnementEntreprise, PlateformeConfig
        from apps.noyau.services_abonnement import assurer_forfaits_par_defaut

        PlateformeConfig.objects.create(default_trial_days=1)
        plan_gratuit = next(
            plan for plan in assurer_forfaits_par_defaut() if plan.code == "gratuit_limite"
        )

        response = self.client.patch(
            f"/api/v1/noyau/plateforme-admin/entreprises/{self.entreprise.id}/abonnement/",
            {"reason": "Initialisation du forfait"},
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        subscription = AbonnementEntreprise.objects.get(entreprise=self.entreprise)
        self.assertEqual(subscription.plan_code, "gratuit_limite")
        self.assertEqual(subscription.trial_days_snapshot, 1)
        self.assertEqual(
            subscription.trial_end_at - subscription.trial_start_at,
            timedelta(days=1),
        )

    def test_platform_plan_api_rejects_a_pro_trial(self):
        PlateformeConfig.objects.create(default_trial_days=1)
        from apps.noyau.services_abonnement import assurer_forfaits_par_defaut

        assurer_forfaits_par_defaut()
        response_free = self.client.patch(
            "/api/v1/abonnements/plans/gratuit_limite/",
            {"trialEligible": True, "trialDurationDays": 1},
            format="json",
        )
        self.assertEqual(response_free.status_code, 200)
        self.assertEqual(response_free.data["plan"]["trialDurationDays"], 1)

        response_free_zero = self.client.patch(
            "/api/v1/abonnements/plans/gratuit_limite/",
            {"trialEligible": True, "trialDurationDays": 0},
            format="json",
        )
        self.assertEqual(response_free_zero.status_code, 400)

        response = self.client.patch(
            "/api/v1/abonnements/plans/pro/",
            {"trialEligible": True, "trialDurationDays": 30},
            format="json",
        )

        self.assertEqual(response.status_code, 400)

    def test_payment_validation_cycle_duration_and_refund_coherence(self):
        from apps.noyau.models import AbonnementEntreprise, PaiementAbonnement, PlanAbonnement

        plan_pro, _ = PlanAbonnement.objects.get_or_create(
            code="pro",
            defaults={
                "name": "Pro PME",
                "monthly_price_cents": 2900,
                "annual_price_cents": 29000,
                "currency": "USD",
                "trial_duration_days": 30,
            },
        )
        sub = AbonnementEntreprise.objects.create(
            entreprise=self.entreprise,
            plan=plan_pro,
            plan_code=plan_pro.code,
            plan_name_snapshot=plan_pro.name,
            status=AbonnementEntreprise.Statut.EN_ATTENTE_PAIEMENT,
            billing_cycle=AbonnementEntreprise.Frequence.ANNUEL,
        )
        paiement = PaiementAbonnement.objects.create(
            entreprise=self.entreprise,
            abonnement=sub,
            plan_code="pro",
            plan_name_snapshot="Pro PME",
            billing_cycle=AbonnementEntreprise.Frequence.ANNUEL,
            amount_cents=29000,
            currency="USD",
            status=PaiementAbonnement.Statut.EN_VERIFICATION,
            payment_method="moncash",
            proof_reference="MC-998877",
            transaction_reference="PAY-TEST-COH-001",
        )

        # Valider paiement annuel => echeance ~ 1 an
        val_res = self.client.post(
            "/api/v1/abonnements/paiements/valider-admin/",
            {"transactionReference": paiement.transaction_reference, "outcome": "REUSSI"},
            format="json",
        )
        self.assertEqual(val_res.status_code, 200)
        sub.refresh_from_db()
        self.assertEqual(sub.status, AbonnementEntreprise.Statut.ACTIF)
        self.assertGreaterEqual((sub.current_period_end - timezone.now()).days, 360)

        # Remboursement sans motif refuse
        bad_refund = self.client.post(
            "/api/v1/abonnements/paiements/valider-admin/",
            {"transactionReference": paiement.transaction_reference, "outcome": "REMBOURSE", "reason": ""},
            format="json",
        )
        self.assertEqual(bad_refund.status_code, 400)

        # Remboursement avec motif => ne laisse pas l'abonnement Actif
        good_refund = self.client.post(
            "/api/v1/abonnements/paiements/valider-admin/",
            {
                "transactionReference": paiement.transaction_reference,
                "outcome": "REMBOURSE",
                "reason": "Double facturation client",
                "cancelSubscription": True,
            },
            format="json",
        )
        self.assertEqual(good_refund.status_code, 200)
        sub.refresh_from_db()
        self.assertNotEqual(sub.status, AbonnementEntreprise.Statut.ACTIF)

    def test_django_admin_isolation_and_platform_staff_rbac(self):
        from django.contrib import admin as django_admin
        from django.test import RequestFactory
        from apps.ventes.models import Client, DocumentVente
        from apps.comptabilite.models import EcritureComptable

        rf = RequestFactory()
        req = rf.get("/clairLivre/")
        req.user = self.superuser

        for model in (Client, DocumentVente, EcritureComptable):
            model_admin = django_admin.site._registry.get(model)
            self.assertIsNotNone(model_admin)
            self.assertTrue(model_admin.has_view_permission(req))
            self.assertFalse(model_admin.has_add_permission(req))
            self.assertFalse(model_admin.has_change_permission(req))
            self.assertFalse(model_admin.has_delete_permission(req))

        support_user = Utilisateur.objects.create_user(
            email="support.staff@audit.test",
            password="SupportStaff!2026",
            full_name="Agent Support",
            platform_role="support",
        )
        support_client = APIClient()
        support_client.force_authenticate(user=support_user)
        self.assertEqual(support_client.get("/api/v1/noyau/plateforme-admin/apercu/").status_code, 200)
        self.assertEqual(
            support_client.post(
                "/api/v1/abonnements/paiements/valider-admin/",
                {"transactionReference": "PAY-NONE", "outcome": "REUSSI"},
                format="json",
            ).status_code,
            403,
        )

