from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("ventes", "0008_sessioncaisse"),
    ]

    operations = [
        migrations.AddField(
            model_name="produit",
            name="variants",
            field=models.JSONField(blank=True, default=list),
        ),
    ]
