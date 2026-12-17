from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("noyau", "0008_plateforme_console_enrichissement"),
    ]

    operations = [
        migrations.AddField(
            model_name="entreprise",
            name="pos_payment_methods_config",
            field=models.JSONField(blank=True, default=list),
        ),
        migrations.AddField(
            model_name="entreprise",
            name="notification_preferences",
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
