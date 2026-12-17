"""Tests unitaires pour la compatibilité non destructive des colonnes historiques MySQL."""
from unittest.mock import MagicMock, patch

from django.db import OperationalError
from django.test import SimpleTestCase

from apps.noyau.compat_schema import (
    ColonneLegacyMysql,
    construire_sql_assouplissement_colonne,
    est_erreur_mysql_colonne_inconnue,
    est_erreur_mysql_sans_defaut,
    extraire_nom_colonne_erreur_mysql,
    message_erreur_schema_mysql,
    sauvegarder_avec_compat_colonnes_legacy_mysql,
    valeur_par_defaut_colonne_legacy,
)


class _FakeOps:
    @staticmethod
    def quote_name(name: str) -> str:
        return f"`{name}`"

    @staticmethod
    def adapt_datetimefield_value(value):
        return value.replace(tzinfo=None)


class _FakeConn:
    vendor = "mysql"
    ops = _FakeOps()

    def __init__(self, info_rows=None, fk_rows=None):
        self.info_rows = info_rows or []
        self.fk_rows = fk_rows or []
        self.executed: list[tuple[str, list]] = []

    def cursor(self):
        conn = self

        class _Cursor:
            def __init__(self):
                self._rows = []
                self.lastrowid = None

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def execute(self, sql, params=None):
                conn.executed.append((sql, list(params or [])))
                if "INFORMATION_SCHEMA.COLUMNS" in sql:
                    self._rows = conn.info_rows
                elif "INFORMATION_SCHEMA.KEY_COLUMN_USAGE" in sql:
                    self._rows = conn.fk_rows
                else:
                    self._rows = []

            def fetchall(self):
                return self._rows

        return _Cursor()


class CompatSchemaMysqlTests(SimpleTestCase):
    def test_detection_erreurs_mysql_1364_et_1054(self):
        err_1364 = OperationalError(1364, "Field 'indirect_tax_name' doesn't have a default value")
        self.assertTrue(est_erreur_mysql_sans_defaut(err_1364))
        self.assertFalse(est_erreur_mysql_colonne_inconnue(err_1364))
        self.assertEqual(extraire_nom_colonne_erreur_mysql(err_1364), "indirect_tax_name")
        self.assertIn("reconcilier_schema_mysql --appliquer", message_erreur_schema_mysql(err_1364, debug=False))
        self.assertIn("indirect_tax_name", message_erreur_schema_mysql(err_1364, debug=True))
        self.assertNotIn("indirect_tax_name", message_erreur_schema_mysql(err_1364, debug=False))

        err_1054 = OperationalError(1054, "Unknown column 'noyau_entreprise.indirect_tax_label' in 'field list'")
        self.assertTrue(est_erreur_mysql_colonne_inconnue(err_1054))
        self.assertIn("migrate", message_erreur_schema_mysql(err_1054, debug=False))

    def test_sql_assouplissement_non_destructif(self):
        conn = _FakeConn()
        col_varchar = ColonneLegacyMysql(
            table_name="noyau_entreprise",
            column_name="indirect_tax_name",
            data_type="varchar",
            column_type="varchar(40)",
            character_maximum_length=40,
            character_set_name="utf8mb4",
            collation_name="utf8mb4_unicode_ci",
            extra="",
            is_foreign_key=False,
        )
        sql_v = construire_sql_assouplissement_colonne(conn, col_varchar)
        self.assertEqual(
            sql_v,
            "ALTER TABLE `noyau_entreprise` MODIFY COLUMN `indirect_tax_name` varchar(40) "
            "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL DEFAULT ''",
        )

        col_json = ColonneLegacyMysql(
            table_name="noyau_entreprise",
            column_name="old_meta",
            data_type="json",
            column_type="json",
            character_maximum_length=None,
            character_set_name=None,
            collation_name=None,
            extra="",
            is_foreign_key=False,
        )
        self.assertEqual(
            construire_sql_assouplissement_colonne(conn, col_json),
            "ALTER TABLE `noyau_entreprise` MODIFY COLUMN `old_meta` json NULL",
        )

    def test_valeurs_defaut_colonnes_historiques(self):
        col_tax = ColonneLegacyMysql("noyau_entreprise", "indirect_tax_name", "varchar", "varchar(10)", 10, None, None, "", False)
        col_cur = ColonneLegacyMysql("noyau_entreprise", "regional_currency", "varchar", "varchar(3)", 3, None, None, "", False)
        col_num = ColonneLegacyMysql("noyau_entreprise", "legacy_rate", "decimal", "decimal(6,2)", None, None, None, "", False)
        col_enum = ColonneLegacyMysql("noyau_entreprise", "legacy_mode", "enum", "enum('standard','simplifie')", None, None, None, "", False)

        connues = {"indirect_tax_name": "TCA / Taxe locale longue", "regional_currency": "HTG"}
        self.assertEqual(valeur_par_defaut_colonne_legacy(col_tax, connues), "TCA / Taxe")
        self.assertEqual(valeur_par_defaut_colonne_legacy(col_cur, connues), "HTG")
        self.assertEqual(valeur_par_defaut_colonne_legacy(col_num, connues), 0)
        self.assertEqual(valeur_par_defaut_colonne_legacy(col_enum, connues), "standard")

    def test_insert_fallback_mysql_1364_renseigne_colonnes_orphelines(self):
        info_rows = [
            ("id", "char", "char(32)", "NO", None, 32, "utf8mb4", "utf8mb4_unicode_ci", "", "PRI"),
            ("name", "varchar", "varchar(180)", "NO", None, 180, "utf8mb4", "utf8mb4_unicode_ci", "", ""),
            ("indirect_tax_name", "varchar", "varchar(40)", "NO", None, 40, "utf8mb4", "utf8mb4_unicode_ci", "", ""),
            ("regional_currency", "varchar", "varchar(3)", "NO", None, 3, "utf8mb4", "utf8mb4_unicode_ci", "", ""),
        ]
        fake_conn = _FakeConn(info_rows=info_rows, fk_rows=[])

        f_id = MagicMock(column="id", attname="id", primary_key=True, generated=False)
        f_id.get_internal_type.return_value = "UUIDField"
        f_id.pre_save.return_value = "abc123"
        f_id.get_db_prep_save.side_effect = lambda v, connection: v

        f_name = MagicMock(column="name", attname="name", primary_key=False, generated=False)
        f_name.get_internal_type.return_value = "CharField"
        f_name.pre_save.return_value = "Societe Test"
        f_name.get_db_prep_save.side_effect = lambda v, connection: v

        instance = MagicMock()
        instance._state.adding = True
        instance._state.db = "default"
        instance._meta.db_table = "noyau_entreprise"
        instance._meta.local_concrete_fields = [f_id, f_name]

        def super_save_fail(*args, **kwargs):
            raise OperationalError(1364, "Field 'indirect_tax_name' doesn't have a default value")

        class _NoopAtomic:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        with (
            patch("apps.noyau.compat_schema.connections", {"default": fake_conn}),
            patch("apps.noyau.compat_schema.transaction.atomic", return_value=_NoopAtomic()),
        ):
            sauvegarder_avec_compat_colonnes_legacy_mysql(
                instance,
                super_save_fail,
                valeurs_connues={"indirect_tax_name": "TCA", "regional_currency": "HTG"},
            )

        self.assertFalse(instance._state.adding)
        inserts = [(sql, params) for sql, params in fake_conn.executed if sql.startswith("INSERT INTO")]
        self.assertEqual(len(inserts), 1)
        sql, params = inserts[0]
        self.assertIn("`indirect_tax_name`", sql)
        self.assertIn("`regional_currency`", sql)
        self.assertEqual(params, ["abc123", "Societe Test", "TCA", "HTG"])

    def test_insert_fallback_refuse_colonne_fk_orpheline(self):
        info_rows = [
            ("id", "char", "char(32)", "NO", None, 32, "utf8mb4", "utf8mb4_unicode_ci", "", "PRI"),
            ("old_parent_id", "char", "char(32)", "NO", None, 32, "utf8mb4", "utf8mb4_unicode_ci", "", "MUL"),
        ]
        fake_conn = _FakeConn(info_rows=info_rows, fk_rows=[("old_parent_id",)])

        f_id = MagicMock(column="id", attname="id", primary_key=True, generated=False)
        instance = MagicMock()
        instance._state.adding = True
        instance._state.db = "default"
        instance._meta.db_table = "noyau_entreprise"
        instance._meta.local_concrete_fields = [f_id]

        def super_save_fail(*args, **kwargs):
            raise OperationalError(1364, "Field 'old_parent_id' doesn't have a default value")

        class _NoopAtomic:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        with (
            patch("apps.noyau.compat_schema.connections", {"default": fake_conn}),
            patch("apps.noyau.compat_schema.transaction.atomic", return_value=_NoopAtomic()),
        ):
            with self.assertRaises(OperationalError):
                sauvegarder_avec_compat_colonnes_legacy_mysql(instance, super_save_fail)
