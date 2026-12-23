from importlib import import_module
from django.apps import apps
from django.db import connection
from django.test import TestCase
from apps.noyau.models import EspaceSnapshot
from apps.utilisateurs.models import (
    Utilisateur,
    generer_username_depuis_email,
    normaliser_base_username,
)


class UsernameGenerationTests(TestCase):
    def test_extraire_et_nettoyer_prefixe_email(self):
        self.assertEqual(normaliser_base_username("baoulynelson@gmail.com"), "baoulynelson")
        self.assertEqual(normaliser_base_username("José.García+pro@gmail.com"), "jose.garciapro")
        self.assertEqual(normaliser_base_username("ab@example.com"), "ab0")
        self.assertEqual(normaliser_base_username("!!!@example.com"), "user")
        self.assertNotIn("@", normaliser_base_username("user@domain.com"))

    def test_suffixe_numerique_incremental_en_cas_de_doublon(self):
        u1 = Utilisateur.objects.create_user(
            email="baoulynelson@gmail.com",
            full_name="Baouly 1",
        )
        u2 = Utilisateur.objects.create_user(
            email="baoulynelson@yahoo.fr",
            full_name="Baouly 2",
        )
        u3 = Utilisateur.objects.create_user(
            email="baoulynelson@outlook.com",
            full_name="Baouly 3",
        )
        self.assertEqual(u1.username, "baoulynelson")
        self.assertEqual(u2.username, "baoulynelson1")
        self.assertEqual(u3.username, "baoulynelson2")

    def test_username_explicite_avec_arobase_est_nettoye(self):
        user = Utilisateur.objects.create_user(
            email="legacy.user@gmail.com",
            username="legacy.user@gmail.com",
            full_name="Legacy User",
        )
        self.assertEqual(user.username, "legacy.user")
        self.assertNotIn("@", user.username)

    def test_longueur_maximale_respectee_avec_suffixe(self):
        long_local = "a" * 60
        u1 = Utilisateur.objects.create_user(
            email=f"{long_local}@gmail.com",
            full_name="Long 1",
        )
        u2 = generer_username_depuis_email(Utilisateur, f"{long_local}@yahoo.fr")
        self.assertEqual(len(u1.username), 50)
        self.assertEqual(len(u2), 50)
        self.assertTrue(u2.endswith("1"))
        self.assertNotEqual(u1.username, u2)

    def test_migration_nettoie_usernames_existants_et_snapshot(self):
        u1 = Utilisateur.objects.create(
            email="baouly@gmail.com",
            username="baouly@gmail.com",
            full_name="Baouly One",
        )
        u2 = Utilisateur.objects.create(
            email="baouly@yahoo.fr",
            username="baouly@yahoo.fr",
            full_name="Baouly Two",
        )
        EspaceSnapshot.objects.update_or_create(
            id=1,
            defaults={
                "payload": {
                    "platformSuperusers": [{"id": str(u1.id), "username": u1.username}],
                    "companies": {
                        "c1": {
                            "users": [
                                {"id": str(u1.id), "username": u1.username},
                                {"id": str(u2.id), "username": u2.username},
                            ]
                        }
                    },
                }
            },
        )
        migration_mod = import_module("apps.utilisateurs.migrations.0010_nettoyer_usernames_emails")
        with connection.schema_editor() as schema_editor:
            migration_mod.nettoyer_usernames_emails(apps, schema_editor)

        u1.refresh_from_db()
        u2.refresh_from_db()
        self.assertEqual(u1.username, "baouly")
        self.assertEqual(u2.username, "baouly1")

        snap = EspaceSnapshot.objects.get(id=1)
        self.assertEqual(snap.payload["platformSuperusers"][0]["username"], "baouly")
        users_snap = snap.payload["companies"]["c1"]["users"]
        self.assertEqual(users_snap[0]["username"], "baouly")
        self.assertEqual(users_snap[1]["username"], "baouly1")
