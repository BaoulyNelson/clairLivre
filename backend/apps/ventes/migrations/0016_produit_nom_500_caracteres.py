from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("ventes", "0015_merge_20261216_1430"),
    ]

    operations = [
        migrations.AlterField(
            model_name="produit",
            name="name",
            field=models.CharField(max_length=500),
        ),
    ]
