"""Compatibilité et audit non destructif des colonnes historiques MySQL.

Lorsqu'une base MySQL existante provient d'une version antérieure du schéma
(ex. colonnes ``indirect_tax_name`` ou ``regional_currency`` restées en
``NOT NULL`` sans valeur ``DEFAULT`` sur ``noyau_entreprise``), MySQL en mode
``STRICT_TRANS_TABLES`` rejette les ``INSERT`` avec l'erreur 1364.

Ce module permet :
1. D'auditer toutes les tables des applications ``apps.*`` sans jamais supprimer
   ni modifier de données métier.
2. De construire des requêtes ``ALTER TABLE ... MODIFY COLUMN ... NULL`` sûres
   pour la commande ``python manage.py reconcilier_schema_mysql --appliquer``.
3. D'insérer proprement un modèle (ex. ``Entreprise``) même avant exécution de
   la réconciliation, en renseignant les colonnes orphelines non-FK détectées
   dans ``INFORMATION_SCHEMA`` avec des valeurs cohérentes, tout en émettant un
   avertissement journalisé.
"""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from typing import Any, Callable

from django.apps import apps as django_apps
from django.db import DatabaseError, connections, router, transaction
from django.utils import timezone

logger = logging.getLogger(__name__)

_IDENT_RE = re.compile(r"^[A-Za-z0-9_]+$")
_CHAR_TYPES = {"char", "varchar"}
_NO_DEFAULT_TYPES = {"tinytext", "text", "mediumtext", "longtext", "tinyblob", "blob", "mediumblob", "longblob", "json", "geometry"}
_INT_TYPES = {"tinyint", "smallint", "mediumint", "int", "integer", "bigint", "bit"}
_NUMERIC_TYPES = {"decimal", "numeric", "float", "double", "real"}
_BINARY_TYPES = {"binary", "varbinary", "tinyblob", "blob", "mediumblob", "longblob"}
_ENUM_FIRST_RE = re.compile(r"^enum\('((?:[^'\\]|\\.|'')*)'", re.IGNORECASE)
_ERR_COL_RE = re.compile(r"(?:Field|Unknown column)\s+'([^']+)'", re.IGNORECASE)
_TABLES_AVERTIES: set[tuple[str, tuple[str, ...]]] = set()


@dataclass(frozen=True)
class ColonneLegacyMysql:
    """Description d'une colonne MySQL orpheline ``NOT NULL`` sans valeur par défaut."""

    table_name: str
    column_name: str
    data_type: str
    column_type: str
    character_maximum_length: int | None
    character_set_name: str | None
    collation_name: str | None
    extra: str
    is_foreign_key: bool


def _extraire_code_mysql(exc: BaseException) -> int | None:
    """Retourne le code numérique MySQL/MariaDB d'une exception DBAPI/Django."""
    for candidat in (exc, getattr(exc, "__cause__", None), getattr(exc, "__context__", None)):
        if candidat is None:
            continue
        args = getattr(candidat, "args", ())
        if args and isinstance(args[0], int):
            return args[0]
        errno = getattr(candidat, "errno", None)
        if isinstance(errno, int):
            return errno
    return None


def est_erreur_mysql_sans_defaut(exc: BaseException) -> bool:
    """Vrai si l'exception correspond à l'erreur MySQL 1364 (champ sans valeur par défaut)."""
    if _extraire_code_mysql(exc) == 1364:
        return True
    msg = str(exc).lower()
    return "doesn't have a default value" in msg or "field '" in msg and "default value" in msg


def est_erreur_mysql_colonne_inconnue(exc: BaseException) -> bool:
    """Vrai si l'exception correspond à l'erreur MySQL 1054 (colonne inconnue)."""
    if _extraire_code_mysql(exc) == 1054:
        return True
    return "unknown column" in str(exc).lower()


def extraire_nom_colonne_erreur_mysql(exc: BaseException) -> str | None:
    """Extrait le nom de colonne mentionné dans une erreur MySQL 1364 ou 1054."""
    match = _ERR_COL_RE.search(str(exc))
    if not match:
        return None
    col = match.group(1).strip()
    return col[:128] if col else None


def message_erreur_schema_mysql(exc: BaseException, *, debug: bool = False) -> str | None:
    """Retourne un message exploitable pour les erreurs de dérive de schéma MySQL (1364 / 1054)."""
    if est_erreur_mysql_sans_defaut(exc):
        col = extraire_nom_colonne_erreur_mysql(exc)
        detail_col = f" (colonne « {col} »)" if (debug and col) else ""
        return (
            f"Schéma MySQL non aligné : une colonne historique obligatoire sans valeur par défaut "
            f"bloque la création{detail_col}. Exécutez "
            f"« python manage.py reconcilier_schema_mysql --appliquer » sans supprimer votre base."
        )
    if est_erreur_mysql_colonne_inconnue(exc):
        col = extraire_nom_colonne_erreur_mysql(exc)
        detail_col = f" (colonne « {col} »)" if (debug and col) else ""
        return (
            f"Schéma MySQL incomplet : une colonne attendue est absente{detail_col}. "
            f"Exécutez « python manage.py makemigrations && python manage.py migrate »."
        )
    return None


def _est_identifiant_sur(nom: str | None) -> bool:
    return bool(nom and _IDENT_RE.match(nom))


def lister_colonnes_table_mysql(conn, table_name: str) -> list[dict[str, Any]]:
    """Retourne les métadonnées ``INFORMATION_SCHEMA.COLUMNS`` d'une table MySQL."""
    with conn.cursor() as cursor:
        cursor.execute(
            """
            SELECT
                COLUMN_NAME,
                DATA_TYPE,
                COLUMN_TYPE,
                IS_NULLABLE,
                COLUMN_DEFAULT,
                CHARACTER_MAXIMUM_LENGTH,
                CHARACTER_SET_NAME,
                COLLATION_NAME,
                EXTRA,
                COLUMN_KEY
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME = %s
            ORDER BY ORDINAL_POSITION
            """,
            [table_name],
        )
        rows = cursor.fetchall()
    return [
        {
            "column_name": str(r[0]),
            "data_type": str(r[1] or "").lower(),
            "column_type": str(r[2] or ""),
            "is_nullable": str(r[3] or "").upper() == "YES",
            "column_default": r[4],
            "character_maximum_length": int(r[5]) if r[5] is not None else None,
            "character_set_name": str(r[6]) if r[6] else None,
            "collation_name": str(r[7]) if r[7] else None,
            "extra": str(r[8] or ""),
            "column_key": str(r[9] or "").upper(),
        }
        for r in rows
    ]


def _lister_colonnes_fk_mysql(conn, table_name: str) -> set[str]:
    """Retourne les colonnes portant une contrainte de clé étrangère sur ``table_name``."""
    with conn.cursor() as cursor:
        cursor.execute(
            """
            SELECT COLUMN_NAME
            FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME = %s
              AND REFERENCED_TABLE_NAME IS NOT NULL
            """,
            [table_name],
        )
        return {str(r[0]) for r in cursor.fetchall()}


def lister_colonnes_legacy_sans_defaut_mysql(
    conn,
    table_name: str,
    model_columns: set[str],
) -> list[ColonneLegacyMysql]:
    """Identifie les colonnes MySQL absentes du modèle qui sont ``NOT NULL`` sans ``DEFAULT``."""
    cols = lister_colonnes_table_mysql(conn, table_name)
    if not cols:
        return []
    model_cols_lower = {c.lower() for c in model_columns}
    fk_cols = {c.lower() for c in _lister_colonnes_fk_mysql(conn, table_name)}
    resultat: list[ColonneLegacyMysql] = []
    for info in cols:
        nom = info["column_name"]
        if nom.lower() in model_cols_lower:
            continue
        if info["is_nullable"]:
            continue
        if info["column_default"] is not None:
            continue
        extra_lower = info["extra"].lower()
        if "auto_increment" in extra_lower or "generated" in extra_lower:
            continue
        if info["column_key"] == "PRI":
            continue
        if not _est_identifiant_sur(nom):
            continue
        resultat.append(
            ColonneLegacyMysql(
                table_name=table_name,
                column_name=nom,
                data_type=info["data_type"],
                column_type=info["column_type"],
                character_maximum_length=info["character_maximum_length"],
                character_set_name=info["character_set_name"],
                collation_name=info["collation_name"],
                extra=info["extra"],
                is_foreign_key=nom.lower() in fk_cols,
            )
        )
    return resultat


def valeur_par_defaut_colonne_legacy(
    col: ColonneLegacyMysql,
    valeurs_connues: dict[str, Any] | None = None,
    *,
    conn=None,
) -> Any:
    """Calcule une valeur cohérente et typée pour une colonne historique orpheline non-FK."""
    connues = {k.lower(): v for k, v in (valeurs_connues or {}).items()}
    max_len = col.character_maximum_length
    if col.column_name.lower() in connues and connues[col.column_name.lower()] is not None:
        val = connues[col.column_name.lower()]
        if isinstance(val, str) and max_len and max_len > 0:
            return val[:max_len]
        return val

    dtype = col.data_type.lower()
    if dtype in _CHAR_TYPES or dtype in {"tinytext", "text", "mediumtext", "longtext", "set"}:
        return ""
    if dtype == "enum":
        match = _ENUM_FIRST_RE.match(col.column_type.strip())
        if match:
            return match.group(1).replace("''", "'").replace("\\'", "'")
        return ""
    if dtype in _INT_TYPES or dtype in _NUMERIC_TYPES:
        return 0
    if dtype == "json":
        return "{}"
    if dtype == "date":
        return timezone.localdate().isoformat()
    if dtype in {"datetime", "timestamp"}:
        maintenant = timezone.now()
        if conn is not None:
            return conn.ops.adapt_datetimefield_value(maintenant)
        return maintenant.replace(tzinfo=None)
    if dtype == "time":
        return "00:00:00"
    if dtype == "year":
        return timezone.now().year
    if dtype in _BINARY_TYPES:
        return b""
    return ""


def construire_sql_assouplissement_colonne(conn, col: ColonneLegacyMysql) -> str:
    """Construit l'ordre ``ALTER TABLE ... MODIFY COLUMN`` non destructif pour une colonne legacy."""
    if not _est_identifiant_sur(col.table_name) or not _est_identifiant_sur(col.column_name):
        raise ValueError(f"Identifiant SQL invalide : {col.table_name}.{col.column_name}")
    col_type = col.column_type.strip()
    if not col_type or ";" in col_type or "--" in col_type or "/*" in col_type:
        raise ValueError(f"Type SQL inattendu pour {col.table_name}.{col.column_name}: {col_type!r}")

    q_table = conn.ops.quote_name(col.table_name)
    q_col = conn.ops.quote_name(col.column_name)
    clause_charset = ""
    if col.data_type in (_CHAR_TYPES | {"tinytext", "text", "mediumtext", "longtext", "enum", "set"}):
        if _est_identifiant_sur(col.character_set_name):
            clause_charset += f" CHARACTER SET {col.character_set_name}"
        if _est_identifiant_sur(col.collation_name):
            clause_charset += f" COLLATE {col.collation_name}"

    if col.data_type in _CHAR_TYPES:
        null_default = "NULL DEFAULT ''"
    elif col.data_type in _NO_DEFAULT_TYPES:
        # MySQL 5.7/MariaDB refusent une clause DEFAULT explicite sur TEXT/BLOB/JSON/GEOMETRY
        null_default = "NULL"
    else:
        null_default = "NULL DEFAULT NULL"

    return f"ALTER TABLE {q_table} MODIFY COLUMN {q_col} {col_type}{clause_charset} {null_default}"


def auditer_schema_mysql(
    conn,
    *,
    tables_filtre: set[str] | None = None,
) -> dict[str, Any]:
    """Audite toutes les tables des modèles ``apps.*`` sur MySQL sans aucune écriture."""
    legacy_sans_defaut: list[ColonneLegacyMysql] = []
    colonnes_manquantes: list[tuple[str, str]] = []
    tables_inspectees = 0
    tables_vues: set[str] = set()

    for model in django_apps.get_models():
        if not model._meta.managed or model._meta.proxy:
            continue
        if not model.__module__.startswith("apps."):
            continue
        table = model._meta.db_table
        if table in tables_vues:
            continue
        if tables_filtre and table not in tables_filtre:
            continue
        tables_vues.add(table)

        cols_db = lister_colonnes_table_mysql(conn, table)
        if not cols_db:
            # Table pas encore créée par migrate
            continue
        tables_inspectees += 1
        db_cols_lower = {c["column_name"].lower() for c in cols_db}
        model_cols = {f.column for f in model._meta.local_concrete_fields}
        for col_modele in sorted(model_cols):
            if col_modele.lower() not in db_cols_lower:
                colonnes_manquantes.append((table, col_modele))

        legacy_sans_defaut.extend(
            lister_colonnes_legacy_sans_defaut_mysql(conn, table, model_cols)
        )

    return {
        "tables_inspectees": tables_inspectees,
        "legacy_sans_defaut": legacy_sans_defaut,
        "colonnes_manquantes": colonnes_manquantes,
    }


def _inserer_avec_colonnes_legacy_mysql(
    instance,
    *,
    using: str,
    valeurs_connues: dict[str, Any],
    raw: bool,
    erreur_origine: BaseException,
) -> None:
    """Insère une instance sur MySQL en renseignant les colonnes orphelines ``NOT NULL`` sans défaut."""
    conn = connections[using]
    meta = instance._meta
    table_name = meta.db_table
    if not _est_identifiant_sur(table_name):
        raise erreur_origine

    champs_concrets = list(meta.local_concrete_fields)
    model_cols = {f.column for f in champs_concrets}
    colonnes_legacy = lister_colonnes_legacy_sans_defaut_mysql(conn, table_name, model_cols)
    if not colonnes_legacy:
        # L'erreur 1364 ne provient pas d'une colonne historique orpheline : ne rien masquer.
        raise erreur_origine

    fks_bloquantes = [c.column_name for c in colonnes_legacy if c.is_foreign_key]
    if fks_bloquantes:
        logger.error(
            "Insertion impossible dans %s : colonnes historiques FK obligatoires sans valeur par défaut (%s). "
            "Exécutez « python manage.py reconcilier_schema_mysql --appliquer ».",
            table_name,
            ", ".join(fks_bloquantes),
        )
        raise erreur_origine

    noms_colonnes_sql: list[str] = []
    valeurs_sql: list[Any] = []
    champ_auto_pk = None

    for champ in champs_concrets:
        if getattr(champ, "generated", False):
            continue
        val = getattr(instance, champ.attname) if raw else champ.pre_save(instance, add=True)
        if champ.primary_key and val is None and champ.get_internal_type() in {
            "AutoField",
            "BigAutoField",
            "SmallAutoField",
        }:
            champ_auto_pk = champ
            continue
        val_prep = champ.get_db_prep_save(val, connection=conn)
        noms_colonnes_sql.append(conn.ops.quote_name(champ.column))
        valeurs_sql.append(val_prep)

    noms_legacy: list[str] = []
    for col in colonnes_legacy:
        noms_colonnes_sql.append(conn.ops.quote_name(col.column_name))
        valeurs_sql.append(
            valeur_par_defaut_colonne_legacy(col, valeurs_connues, conn=conn)
        )
        noms_legacy.append(col.column_name)

    placeholders = ", ".join(["%s"] * len(valeurs_sql))
    sql = f"INSERT INTO {conn.ops.quote_name(table_name)} ({', '.join(noms_colonnes_sql)}) VALUES ({placeholders})"

    with conn.cursor() as cursor:
        cursor.execute(sql, valeurs_sql)
        if champ_auto_pk is not None and cursor.lastrowid is not None:
            setattr(instance, champ_auto_pk.attname, cursor.lastrowid)

    instance._state.adding = False
    instance._state.db = using

    cle_warn = (table_name, tuple(sorted(noms_legacy)))
    if cle_warn not in _TABLES_AVERTIES:
        _TABLES_AVERTIES.add(cle_warn)
        logger.warning(
            "Compatibilité schéma MySQL appliquée lors de l'insertion dans « %s » pour les colonnes "
            "historiques NOT NULL sans défaut : %s. Exécutez "
            "« python manage.py reconcilier_schema_mysql --appliquer » pour assouplir ces colonnes.",
            table_name,
            ", ".join(noms_legacy),
        )


def sauvegarder_avec_compat_colonnes_legacy_mysql(
    instance,
    super_save: Callable[..., Any],
    *args,
    valeurs_connues: dict[str, Any] | None = None,
    **kwargs,
) -> Any:
    """Exécute ``super_save`` et, uniquement sur MySQL en cas d'erreur 1364 à l'INSERT,
    complète automatiquement les colonnes historiques orphelines non-FK sans toucher aux données.
    """
    using = kwargs.get("using") or instance._state.db or router.db_for_write(instance.__class__, instance=instance)
    force_update = bool(kwargs.get("force_update", False))
    est_insertion = bool(instance._state.adding) and not force_update
    if not est_insertion or connections[using].vendor != "mysql":
        return super_save(*args, **kwargs)

    try:
        with transaction.atomic(using=using):
            return super_save(*args, **kwargs)
    except DatabaseError as exc:
        if not est_erreur_mysql_sans_defaut(exc):
            raise
        _inserer_avec_colonnes_legacy_mysql(
            instance,
            using=using,
            valeurs_connues=valeurs_connues or {},
            raw=bool(kwargs.get("raw", False)),
            erreur_origine=exc,
        )
        return None
