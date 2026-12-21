from django.db import migrations, models


def corriger_flags_essai_abonnement_paye(apps, schema_editor):
    database = schema_editor.connection.alias
    Utilisateur = apps.get_model("utilisateurs", "Utilisateur")
    MembreEntreprise = apps.get_model("utilisateurs", "MembreEntreprise")
    AbonnementEntreprise = apps.get_model("noyau", "AbonnementEntreprise")
    HistoriqueAbonnement = apps.get_model("noyau", "HistoriqueAbonnement")
    RegistreEmpreinteEssai = apps.get_model("noyau", "RegistreEmpreinteEssai")

    abonnements_essai = AbonnementEntreprise.objects.using(database).filter(
        models.Q(status="essai")
        | models.Q(modality="essai")
        | models.Q(trial_start_at__isnull=False)
        | models.Q(trial_days_snapshot__gt=0)
    )
    entreprises_avec_essai = set(
        abonnements_essai.values_list("entreprise_id", flat=True)
    )
    entreprises_avec_essai.update(
        HistoriqueAbonnement.objects.using(database)
        .filter(action__in=["essai_demarre", "essai_expire", "essai_prolonge"])
        .values_list("entreprise_id", flat=True)
    )

    utilisateurs_avec_essai = set(
        MembreEntreprise.objects.using(database)
        .filter(
            entreprise_id__in=entreprises_avec_essai,
            role="Propriétaire",
        )
        .values_list("utilisateur_id", flat=True)
    )

    source_users = set(
        RegistreEmpreinteEssai.objects.using(database)
        .exclude(source_user_id="")
        .values_list("source_user_id", flat=True)
    )
    flags_existants = list(
        Utilisateur.objects.using(database)
        .filter(has_used_free_trial=True)
        .values_list("pk", "free_trial_used_at")
    )
    utilisateurs_avec_essai.update(
        user_id for user_id, _ in flags_existants if str(user_id) in source_users
    )

    abonnements_suspects = AbonnementEntreprise.objects.using(database).filter(
        models.Q(status__in=["expire", "annule", "suspendu"])
        | models.Q(trial_end_at__isnull=False)
    ).exclude(
        models.Q(status="essai")
        | models.Q(modality="essai")
        | models.Q(trial_start_at__isnull=False)
        | models.Q(trial_days_snapshot__gt=0)
    )
    dates_suspectes_par_entreprise = {}
    for entreprise_id, trial_end_at, started_at in abonnements_suspects.values_list(
        "entreprise_id", "trial_end_at", "started_at"
    ):
        dates_suspectes_par_entreprise.setdefault(entreprise_id, set()).add(
            trial_end_at or started_at
        )

    ids_entreprises_suspectes = set(dates_suspectes_par_entreprise)
    membres_suspects = MembreEntreprise.objects.using(database).filter(
        entreprise_id__in=ids_entreprises_suspectes,
        role="Propriétaire",
    ).values_list("utilisateur_id", "entreprise_id")
    dates_suspectes_par_utilisateur = {}
    for user_id, entreprise_id in membres_suspects:
        dates_suspectes_par_utilisateur.setdefault(user_id, set()).update(
            dates_suspectes_par_entreprise[entreprise_id]
        )

    # Undo the legacy flag only when its saved timestamp matches a non-trial subscription.
    false_positives = [
        user_id
        for user_id, used_at in flags_existants
        if user_id not in utilisateurs_avec_essai
        and used_at is not None
        and used_at in dates_suspectes_par_utilisateur.get(user_id, set())
    ]
    if false_positives:
        Utilisateur.objects.using(database).filter(pk__in=false_positives).update(
            has_used_free_trial=False,
            free_trial_used_at=None,
        )


class Migration(migrations.Migration):
    dependencies = [
        ("utilisateurs", "0008_utilisateur_has_used_free_trial"),
        ("noyau", "0014_registre_empreinte_essai"),
    ]

    operations = [
        migrations.RunPython(
            corriger_flags_essai_abonnement_paye,
            migrations.RunPython.noop,
        ),
    ]
