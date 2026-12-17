from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("noyau", "0010_passerelles_en_ligne_et_webhooks"),
    ]

    operations = [
        migrations.AddField(
            model_name="evenementwebhookpaiement",
            name="target_type",
            field=models.CharField(db_index=True, default="subscription", max_length=32),
        ),
    ]
