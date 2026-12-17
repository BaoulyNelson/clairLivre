"""Migration de données : copie les codes-barres existants de Produit.barcode vers CodeBarreProduit."""
import re
from django.db import migrations


def _normaliser(brut: str) -> str:
    return re.sub(r"[\s\u00A0\u202F\-–—\u0000-\u001F\u007F]+", "", str(brut or "")).upper()[:64]


def _deviner_type(code: str) -> str:
    if code.isdigit():
        if len(code) == 13:
            somme = sum(int(ch) * (1 if i % 2 == 0 else 3) for i, ch in enumerate(code[:12]))
            cle = str((10 - (somme % 10)) % 10)
            if code[12] == cle:
                return "ISBN13" if code.startswith(("978", "979")) else "EAN13"
            return "INTERNE"
        if len(code) == 12:
            somme = sum(int(ch) * (3 if i % 2 == 0 else 1) for i, ch in enumerate(code[:11]))
            cle = str((10 - (somme % 10)) % 10)
            if code[11] == cle:
                return "UPC_A"
            return "INTERNE"
    return "CODE128"


def migrer_codes_barres(apps, schema_editor):
    Produit = apps.get_model("ventes", "Produit")
    CodeBarreProduit = apps.get_model("ventes", "CodeBarreProduit")
    CompteurCodeBarre = apps.get_model("ventes", "CompteurCodeBarre")

    max_par_entreprise: dict = {}

    for prod in Produit.objects.exclude(barcode="").order_by("created_at", "id"):
        code = _normaliser(prod.barcode)
        if not code:
            continue
        if CodeBarreProduit.objects.filter(entreprise_id=prod.entreprise_id, code=code).exists():
            # Évite d'échouer sur un doublon historique éventuel
            continue
        type_cb = _deviner_type(code)
        est_interne_20 = type_cb == "EAN13" and code.startswith("20")
        source_cb = "GENERE" if est_interne_20 else "FABRICANT"
        CodeBarreProduit.objects.create(
            entreprise_id=prod.entreprise_id,
            produit_id=prod.id,
            code=code,
            type=type_cb,
            source=source_cb,
            principal=True,
        )
        if prod.barcode != code:
            Produit.objects.filter(pk=prod.pk).update(barcode=code)
        if est_interne_20:
            seq = int(code[2:12])
            if seq > max_par_entreprise.get(prod.entreprise_id, 0):
                max_par_entreprise[prod.entreprise_id] = seq

    for ent_id, max_seq in max_par_entreprise.items():
        compteur, cree = CompteurCodeBarre.objects.get_or_create(
            entreprise_id=ent_id,
            defaults={"dernier_numero": max_seq},
        )
        if not cree and compteur.dernier_numero < max_seq:
            compteur.dernier_numero = max_seq
            compteur.save(update_fields=["dernier_numero"])


def annuler_migration_codes_barres(apps, schema_editor):
    # Restaure Produit.barcode depuis les codes principaux avant suppression inverse
    Produit = apps.get_model("ventes", "Produit")
    CodeBarreProduit = apps.get_model("ventes", "CodeBarreProduit")
    for cb in CodeBarreProduit.objects.filter(principal=True):
        Produit.objects.filter(pk=cb.produit_id, barcode="").update(barcode=cb.code)


class Migration(migrations.Migration):
    dependencies = [
        ("ventes", "0006_compteurcodebarre_codebarreproduit"),
    ]

    operations = [
        migrations.RunPython(migrer_codes_barres, annuler_migration_codes_barres),
    ]
