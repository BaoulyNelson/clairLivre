from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("ventes", "0004_monotonic_sequence_constraint"),
    ]

    operations = [
        migrations.AddField(
            model_name="produit",
            name="barcode",
            field=models.CharField(blank=True, db_index=True, default="", max_length=64),
        ),
    ]
