from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("noyau", "0004_journal_audit_before_after_ip"),
    ]

    operations = [
        migrations.AlterField(
            model_name="paiementabonnement",
            name="status",
            field=models.CharField(
                choices=[
                    ("EN_ATTENTE", "En attente"),
                    ("EN_VERIFICATION", "En vérification"),
                    ("REUSSI", "Réussi"),
                    ("ECHOUE", "Échoué"),
                    ("REMBOURSE", "Remboursé"),
                ],
                db_index=True,
                default="EN_ATTENTE",
                max_length=16,
            ),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="converted_amount_cents",
            field=models.BigIntegerField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="converted_currency",
            field=models.CharField(blank=True, default="", max_length=3),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="exchange_rate_applied",
            field=models.DecimalField(blank=True, decimal_places=6, max_digits=14, null=True),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="payment_method",
            field=models.CharField(blank=True, default="", max_length=32),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="proof_note",
            field=models.TextField(blank=True, default=""),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="proof_reference",
            field=models.CharField(blank=True, default="", max_length=120),
        ),
        migrations.AddField(
            model_name="paiementabonnement",
            name="proof_submitted_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
