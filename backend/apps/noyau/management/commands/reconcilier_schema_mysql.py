"""Commande non destructive d'audit et de réconciliation des colonnes historiques MySQL."""
from __future__ import annotations

from django.core.management.base import BaseCommand
from django.db import connection

from apps.noyau.compat_schema import (
    auditer_schema_mysql,
    construire_sql_assouplissement_colonne,
    lister_colonnes_table_mysql,
)


class Command(BaseCommand):
    help = (
        "Inspecte les tables MySQL de ClairLivre pour détecter les colonnes historiques "
        "NOT NULL sans valeur par défaut (ex. indirect_tax_name, regional_currency) et les "
        "colonnes manquantes. Mode lecture seule par défaut ; passez --appliquer pour les "
        "rendre NULLABLE sans supprimer aucune colonne ni donnée."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--appliquer",
            action="store_true",
            help="Applique les ALTER TABLE ... MODIFY COLUMN ... NULL non destructifs sur MySQL.",
        )
        parser.add_argument(
            "--table",
            action="append",
            default=[],
            help="Restreint l'audit à une ou plusieurs tables (ex. --table noyau_entreprise).",
        )

    def _recopier_donnees_historiques_entreprise(self, *, appliquer: bool) -> None:
        """Recopie les valeurs historiques non vides vers les colonnes actuelles si ces dernières sont vides."""
        cols = {c["column_name"].lower(): c["column_name"] for c in lister_colonnes_table_mysql(connection, "noyau_entreprise")}
        if not cols:
            return

        etapes: list[tuple[str, str]] = []
        if "indirect_tax_name" in cols and "indirect_tax_label" in cols:
            etapes.append(
                (
                    "indirect_tax_name -> indirect_tax_label",
                    "UPDATE `noyau_entreprise` "
                    "SET `indirect_tax_label` = LEFT(TRIM(`indirect_tax_name`), 40) "
                    "WHERE (`indirect_tax_label` IS NULL OR TRIM(`indirect_tax_label`) = '') "
                    "AND `indirect_tax_name` IS NOT NULL AND TRIM(`indirect_tax_name`) <> ''",
                )
            )
        if "regional_currency" in cols and "primary_currency" in cols:
            etapes.append(
                (
                    "regional_currency -> primary_currency",
                    "UPDATE `noyau_entreprise` "
                    "SET `primary_currency` = UPPER(TRIM(`regional_currency`)) "
                    "WHERE (`primary_currency` IS NULL OR TRIM(`primary_currency`) = '') "
                    "AND `regional_currency` IS NOT NULL AND CHAR_LENGTH(TRIM(`regional_currency`)) = 3",
                )
            )

        for libelle, sql in etapes:
            if not appliquer:
                self.stdout.write(f"[DRY-RUN] Reprise éventuelle ({libelle}) : {sql};")
                continue
            with connection.cursor() as cursor:
                cursor.execute(sql)
                modifies = cursor.rowcount
            if modifies and modifies > 0:
                self.stdout.write(
                    self.style.SUCCESS(f"Reprise {libelle} : {modifies} ligne(s) complétée(s).")
                )

    def handle(self, *args, **options):
        if connection.vendor != "mysql":
            self.stdout.write(
                f"Moteur détecté : {connection.vendor}. Cette commande ne s'applique qu'à MySQL/MariaDB."
            )
            return

        appliquer = bool(options["appliquer"])
        tables_filtre = {t.strip() for t in (options["table"] or []) if t and t.strip()} or None
        rapport = auditer_schema_mysql(connection, tables_filtre=tables_filtre)
        legacy = rapport["legacy_sans_defaut"]
        manquantes = rapport["colonnes_manquantes"]

        self.stdout.write(f"Tables inspectées : {rapport['tables_inspectees']}")

        if manquantes:
            self.stdout.write(self.style.WARNING("\nColonnes attendues par les modèles mais absentes en base :"))
            for table, col in manquantes:
                self.stdout.write(f"  - {table}.{col}")
            self.stdout.write(
                "Exécutez « python manage.py makemigrations && python manage.py migrate » pour les ajouter."
            )

        if not legacy:
            self.stdout.write(
                self.style.SUCCESS(
                    "Aucune colonne historique NOT NULL sans valeur par défaut détectée."
                )
            )
            return

        self.stdout.write(
            self.style.WARNING(
                f"\n{len(legacy)} colonne(s) historique(s) NOT NULL sans valeur par défaut détectée(s) :"
            )
        )
        for col in legacy:
            tag_fk = " [FK]" if col.is_foreign_key else ""
            self.stdout.write(f"  - {col.table_name}.{col.column_name} ({col.column_type}){tag_fk}")

        if not tables_filtre or "noyau_entreprise" in tables_filtre:
            self._recopier_donnees_historiques_entreprise(appliquer=appliquer)

        appliquees = 0
        for col in legacy:
            sql = construire_sql_assouplissement_colonne(connection, col)
            if not appliquer:
                self.stdout.write(f"[DRY-RUN] {sql};")
                continue
            with connection.cursor() as cursor:
                cursor.execute(sql)
            appliquees += 1
            self.stdout.write(
                self.style.SUCCESS(f"Assouplie (non destructif) : {col.table_name}.{col.column_name}")
            )

        if appliquer:
            self.stdout.write(
                self.style.SUCCESS(
                    f"\nTerminé : {appliquees} colonne(s) assouplie(s). Aucune colonne ni donnée n'a été supprimée."
                )
            )
        else:
            self.stdout.write(
                "\nAucune modification effectuée (mode lecture seule). "
                "Relancez avec « --appliquer » pour rendre ces colonnes optionnelles."
            )
