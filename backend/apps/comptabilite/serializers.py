from rest_framework import serializers

from apps.noyau.validators import (
    obtenir_entreprise_contexte,
    valider_appartenance_entreprise,
    valider_char_uuid_si_present,
)
from .models import (
    CalendrierEtalement,
    CommentaireComptable,
    CompteComptable,
    EcritureComptable,
    Immobilisation,
    LigneBudget,
    LigneEcriture,
    TacheRevisionComptable,
    VueRapportEnregistree,
)


class CompteComptableSerializer(serializers.ModelSerializer):
    class Meta:
        model = CompteComptable
        fields = "__all__"
        read_only_fields = ["entreprise"]


class LigneEcritureSerializer(serializers.ModelSerializer):
    account = serializers.PrimaryKeyRelatedField(
        queryset=CompteComptable.objects.all(),
        required=False,
        allow_null=True,
    )
    account_code = serializers.CharField(max_length=20, required=False, allow_blank=True)
    account_name = serializers.CharField(max_length=160, required=False, allow_blank=True)

    class Meta:
        model = LigneEcriture
        fields = [
            "id",
            "line_index",
            "account",
            "account_code",
            "account_name",
            "description",
            "debit_cents",
            "credit_cents",
            "currency",
            "foreign_amount_cents",
            "exchange_rate",
            "contact_id",
            "contact_name",
            "cost_center_id",
            "location_id",
            "project_id",
            "tax_rate_id",
        ]
        read_only_fields = ["line_index"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        account = attrs.get("account")
        if account is None and attrs.get("account_code"):
            account = CompteComptable.objects.filter(
                entreprise=entreprise,
                code=attrs["account_code"].strip(),
            ).first()
            if account is None:
                raise serializers.ValidationError(
                    {"account_code": "Aucun compte de l'entreprise ne correspond à ce code."}
                )
            attrs["account"] = account
        if account is None:
            raise serializers.ValidationError({"account": "Un compte comptable ou un code de compte est requis."})
        valider_appartenance_entreprise(account, entreprise, "account", "Le compte comptable")

        debit = int(attrs.get("debit_cents", 0) or 0)
        credit = int(attrs.get("credit_cents", 0) or 0)
        if debit < 0 or credit < 0:
            raise serializers.ValidationError("Les montants débit et crédit ne peuvent pas être négatifs.")
        if debit > 0 and credit > 0:
            raise serializers.ValidationError("Une même ligne ne peut pas contenir à la fois un débit et un crédit.")

        if account is not None:
            if not attrs.get("account_code"):
                attrs["account_code"] = account.code
            if not attrs.get("account_name"):
                attrs["account_name"] = account.name
        return attrs


class EcritureComptableSerializer(serializers.ModelSerializer):
    lines = LigneEcritureSerializer(many=True)

    class Meta:
        model = EcritureComptable
        fields = [
            "id",
            "entry_number",
            "date",
            "journal",
            "reference",
            "memo",
            "status",
            "reversed_by_id",
            "reverses_entry_id",
            "source_type",
            "source_id",
            "is_recurring",
            "recurring_frequency",
            "created_by",
            "created_at",
            "chain_index",
            "previous_hash",
            "hash",
            "lines",
        ]
        read_only_fields = [
            "id",
            "created_at",
            "chain_index",
            "previous_hash",
            "hash",
            "status",
            "reversed_by_id",
            "reverses_entry_id",
        ]

    def validate(self, attrs: dict) -> dict:
        if "status" in self.initial_data and self.initial_data.get("status") != EcritureComptable.Statut.VALIDEE:
            raise serializers.ValidationError({"status": "Le statut d'une écriture est géré exclusivement par le moteur scellé."})
        if self.initial_data.get("reversed_by_id") not in (None, "") or self.initial_data.get("reverses_entry_id") not in (None, ""):
            raise serializers.ValidationError("Les liens d'extourne doivent passer par l'action dédiée.")
        if attrs.get("source_type") == "extourne":
            raise serializers.ValidationError({"source_type": "Une extourne doit être générée via l'action d'extourne."})

        lignes = attrs.get("lines") or []
        lignes_actives = [l for l in lignes if (int(l.get("debit_cents", 0) or 0) > 0 or int(l.get("credit_cents", 0) or 0) > 0)]
        if len(lignes_actives) < 2:
            raise serializers.ValidationError({"lines": "Une écriture comptable valide doit comporter au moins deux lignes non nulles."})
        total_debit = sum(int(l.get("debit_cents", 0) or 0) for l in lignes_actives)
        total_credit = sum(int(l.get("credit_cents", 0) or 0) for l in lignes_actives)
        if total_debit <= 0 or total_debit != total_credit:
            raise serializers.ValidationError(
                {"lines": f"Écriture déséquilibrée : débit={total_debit} cts, crédit={total_credit} cts."}
            )
        return attrs

    def create(self, validated_data):
        lignes = validated_data.pop("lines", [])
        entreprise = validated_data.pop("entreprise")
        return EcritureComptable.comptabiliser_avec_lignes(
            entreprise=entreprise,
            lignes_data=lignes,
            **validated_data,
        )


class ImmobilisationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Immobilisation
        fields = "__all__"
        read_only_fields = ["entreprise"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        for champ in ("asset_account_id", "accumulated_dep_account_id", "expense_dep_account_id"):
            valider_char_uuid_si_present(CompteComptable, attrs.get(champ), entreprise, champ, "Le compte comptable")
        return attrs


class LigneBudgetSerializer(serializers.ModelSerializer):
    class Meta:
        model = LigneBudget
        fields = "__all__"
        read_only_fields = ["entreprise"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        valider_appartenance_entreprise(attrs.get("account"), entreprise, "account", "Le compte comptable")
        return attrs


class CalendrierEtalementSerializer(serializers.ModelSerializer):
    class Meta:
        model = CalendrierEtalement
        fields = "__all__"
        read_only_fields = ["entreprise"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        valider_char_uuid_si_present(CompteComptable, attrs.get("balance_account_id"), entreprise, "balance_account_id", "Le compte de bilan")
        valider_char_uuid_si_present(CompteComptable, attrs.get("recognition_account_id"), entreprise, "recognition_account_id", "Le compte de constatation")
        return attrs


class TacheRevisionSerializer(serializers.ModelSerializer):
    class Meta:
        model = TacheRevisionComptable
        fields = "__all__"
        read_only_fields = ["entreprise"]


class CommentaireComptableSerializer(serializers.ModelSerializer):
    class Meta:
        model = CommentaireComptable
        fields = "__all__"
        read_only_fields = ["entreprise"]


class VueRapportSerializer(serializers.ModelSerializer):
    class Meta:
        model = VueRapportEnregistree
        fields = "__all__"
        read_only_fields = ["entreprise"]
