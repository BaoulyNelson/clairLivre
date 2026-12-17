from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("ventes", "0012_pos_enterprise_enrichissements"),
    ]

    operations = [
        migrations.AddField(
            model_name="sessioncaisse",
            name="reconciled_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="sessioncaisse",
            name="reconciled_by_name",
            field=models.CharField(blank=True, default="", max_length=120),
        ),
        migrations.AddField(
            model_name="sessioncaisse",
            name="reconciled_notes",
            field=models.TextField(blank=True, default=""),
        ),
    ]
