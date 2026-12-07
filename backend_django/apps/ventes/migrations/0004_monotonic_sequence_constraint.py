from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("ventes", "0003_add_document_sequence"),
    ]

    operations = [
        migrations.AlterUniqueTogether(
            name="sequencedocument",
            unique_together=set(),
        ),
        migrations.AddConstraint(
            model_name="sequencedocument",
            constraint=models.UniqueConstraint(
                fields=("entreprise", "prefix", "year"),
                name="ventes_sequence_entreprise_prefix_year",
            ),
        ),
    ]
