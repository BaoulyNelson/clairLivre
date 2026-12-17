from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("noyau", "0006_notification_lue"),
    ]

    operations = [
        migrations.AddField(
            model_name="integrationexterne",
            name="mode",
            field=models.CharField(default="simulation", max_length=16),
        ),
        migrations.AddField(
            model_name="integrationexterne",
            name="endpoint_url",
            field=models.TextField(blank=True, default=""),
        ),
        migrations.AddField(
            model_name="integrationexterne",
            name="encrypted_api_key",
            field=models.TextField(blank=True, default=""),
        ),
        migrations.AddField(
            model_name="integrationexterne",
            name="api_key_hint",
            field=models.CharField(blank=True, default="", max_length=16),
        ),
        migrations.AddField(
            model_name="integrationexterne",
            name="sync_frequency",
            field=models.CharField(default="manuel", max_length=24),
        ),
        migrations.AddField(
            model_name="integrationexterne",
            name="sandbox_mode",
            field=models.BooleanField(default=True),
        ),
        migrations.AddField(
            model_name="integrationexterne",
            name="last_test_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="integrationexterne",
            name="last_test_status",
            field=models.CharField(blank=True, default="", max_length=16),
        ),
        migrations.AddField(
            model_name="integrationexterne",
            name="last_test_message",
            field=models.TextField(blank=True, default=""),
        ),
    ]
