import hashlib
import itertools
import json

from django.db import migrations, models


def _hash_entry(entry, lines):
    charge = {
        "chain_index": entry.chain_index,
        "previous_hash": entry.previous_hash,
        "entry_number": entry.entry_number,
        "date": str(entry.date),
        "journal": entry.journal,
        "lines": [
            {
                "account_code": line.account_code,
                "debit_cents": line.debit_cents,
                "credit_cents": line.credit_cents,
            }
            for line in lines
        ],
    }
    payload = json.dumps(charge, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def recuperer_ordre_lignes(apps, schema_editor):
    EcritureComptable = apps.get_model("comptabilite", "EcritureComptable")
    LigneEcriture = apps.get_model("comptabilite", "LigneEcriture")

    for entry in EcritureComptable.objects.all().iterator():
        lines = list(LigneEcriture.objects.filter(ecriture_id=entry.id).order_by("id"))
        if not lines:
            continue
        if len(lines) > 8:
            continue

        matched = None
        for permutation in itertools.permutations(lines):
            if _hash_entry(entry, permutation) == entry.hash:
                matched = permutation
                break
        if matched is None:
            continue

        for line_index, line in enumerate(matched):
            LigneEcriture.objects.filter(pk=line.pk).update(line_index=line_index)


class Migration(migrations.Migration):

    dependencies = [
        ("comptabilite", "0003_alter_vuerapportenregistree_options"),
    ]

    operations = [
        migrations.AddField(
            model_name="ligneecriture",
            name="line_index",
            field=models.PositiveSmallIntegerField(default=0),
        ),
        migrations.RunPython(recuperer_ordre_lignes, migrations.RunPython.noop),
        migrations.AlterModelOptions(
            name="ligneecriture",
            options={"ordering": ["line_index", "id"]},
        ),
    ]
