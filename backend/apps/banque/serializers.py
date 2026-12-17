from rest_framework import serializers

from apps.achats.models import Fournisseur
from apps.comptabilite.models import CompteComptable
from apps.noyau.models import TauxTaxe
from apps.noyau.validators import (
    obtenir_entreprise_contexte,
    valider_appartenance_entreprise,
    valider_uuid_appartenance,
)
from .models import (
    ChequeEmis,
    CompteBancaire,
    RapprochementBancaire,
    RegleBancaire,
    TransactionBancaire,
)


class CompteBancaireSerializer(serializers.ModelSerializer):
    class Meta:
        model = CompteBancaire
        fields = "__all__"
        read_only_fields = ["entreprise"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        valider_uuid_appartenance(CompteComptable, attrs.get("gl_account_id"), entreprise, "gl_account_id", "Le compte comptable GL")
        return attrs


class TransactionBancaireSerializer(serializers.ModelSerializer):
    class Meta:
        model = TransactionBancaire
        fields = "__all__"
        read_only_fields = ["entreprise", "journal_entry_id", "reconciliation_id"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        valider_appartenance_entreprise(attrs.get("bank_account"), entreprise, "bank_account", "Le compte bancaire")
        valider_uuid_appartenance(CompteComptable, attrs.get("suggested_account_id"), entreprise, "suggested_account_id", "Le compte suggéré")
        valider_uuid_appartenance(CompteComptable, attrs.get("category_account_id"), entreprise, "category_account_id", "Le compte de catégorisation")
        valider_uuid_appartenance(TauxTaxe, attrs.get("suggested_tax_rate_id"), entreprise, "suggested_tax_rate_id", "La taxe suggérée")
        valider_uuid_appartenance(TauxTaxe, attrs.get("tax_rate_id"), entreprise, "tax_rate_id", "Le taux de taxe")
        return attrs


class RegleBancaireSerializer(serializers.ModelSerializer):
    class Meta:
        model = RegleBancaire
        fields = "__all__"
        read_only_fields = ["entreprise"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        valider_uuid_appartenance(CompteComptable, attrs.get("assign_account_id"), entreprise, "assign_account_id", "Le compte comptable d'imputation")
        valider_uuid_appartenance(TauxTaxe, attrs.get("assign_tax_rate_id"), entreprise, "assign_tax_rate_id", "Le taux de taxe")
        return attrs


class RapprochementBancaireSerializer(serializers.ModelSerializer):
    class Meta:
        model = RapprochementBancaire
        fields = "__all__"
        read_only_fields = ["entreprise", "status", "closed_at", "closed_by"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        if self.instance is not None and self.instance.status == RapprochementBancaire.Statut.CLOTURE:
            raise serializers.ValidationError("Un rapprochement bancaire clôturé est verrouillé.")
        valider_appartenance_entreprise(attrs.get("bank_account"), entreprise, "bank_account", "Le compte bancaire")
        return attrs


class ChequeEmisSerializer(serializers.ModelSerializer):
    class Meta:
        model = ChequeEmis
        fields = "__all__"
        read_only_fields = ["entreprise", "journal_entry_id"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        valider_appartenance_entreprise(attrs.get("bank_account"), entreprise, "bank_account", "Le compte bancaire")
        valider_uuid_appartenance(Fournisseur, attrs.get("vendor_id"), entreprise, "vendor_id", "Le fournisseur")
        if "amount_cents" in attrs and attrs["amount_cents"] <= 0:
            raise serializers.ValidationError({"amount_cents": "Le montant du chèque doit être strictement positif."})
        return attrs
