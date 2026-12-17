from decimal import Decimal
import uuid
from django.db import transaction
from rest_framework import serializers

from apps.banque.models import CompteBancaire
from apps.comptabilite.models import CompteComptable
from apps.noyau.models import CentreCout, Entrepot, Etablissement, PieceJointe, TauxTaxe
from apps.noyau.permissions import ROLES_COMPTABILITE
from apps.noyau.validators import (
    convertir_centimes_base_decimal,
    obtenir_entreprise_contexte,
    obtenir_membre_contexte,
    valider_appartenance_entreprise,
    valider_uuid_appartenance,
)
from apps.noyau.validations_documents import (
    valider_date_document_hors_periode_verrouillee,
    valider_totaux_document,
)
from apps.paie_projets.models import Employe, Projet
from apps.ventes.models import Client, Produit
from .models import (
    BonCommandeAchat,
    DocumentAchat,
    Fournisseur,
    LigneBonCommande,
    LigneDocumentAchat,
    NoteFraisEmploye,
    PaiementFournisseur,
    ReceptionMarchandise,
)

STATUTS_ACHAT_VERROUILLES = {
    DocumentAchat.Statut.APPROUVEE,
    DocumentAchat.Statut.PARTIELLEMENT_PAYEE,
    DocumentAchat.Statut.PAYEE,
    DocumentAchat.Statut.ANNULEE,
}

STATUTS_ACHAT_NON_PAYABLES = {
    DocumentAchat.Statut.BROUILLON,
    DocumentAchat.Statut.A_APPROUVER,
    DocumentAchat.Statut.ANNULEE,
}


class FournisseurSerializer(serializers.ModelSerializer):
    class Meta:
        model = Fournisseur
        fields = "__all__"
        read_only_fields = ["entreprise"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        valider_uuid_appartenance(
            CompteComptable, attrs.get("default_expense_account_id"), entreprise, "default_expense_account_id", "Le compte de charge par défaut"
        )
        valider_uuid_appartenance(
            TauxTaxe, attrs.get("default_tax_id"), entreprise, "default_tax_id", "La taxe par défaut"
        )
        return attrs


class LigneBonCommandeSerializer(serializers.ModelSerializer):
    class Meta:
        model = LigneBonCommande
        fields = [
            "id",
            "product_id",
            "description",
            "qty_ordered",
            "qty_received",
            "unit_cost_cents",
            "tax_rate_id",
            "account_id",
        ]

    def validate(self, attrs: dict) -> dict:
        if attrs.get("qty_ordered", Decimal("1")) <= 0:
            raise serializers.ValidationError({"qty_ordered": "La quantité commandée doit être positive."})
        if attrs.get("qty_received", Decimal("0")) < 0:
            raise serializers.ValidationError({"qty_received": "La quantité reçue ne peut pas être négative."})
        if attrs.get("unit_cost_cents", 0) < 0:
            raise serializers.ValidationError({"unit_cost_cents": "Le coût unitaire ne peut pas être négatif."})
        return attrs


class BonCommandeAchatSerializer(serializers.ModelSerializer):
    lines = LigneBonCommandeSerializer(many=True)

    class Meta:
        model = BonCommandeAchat
        fields = "__all__"
        read_only_fields = ["entreprise", "status", "converted_bill_id", "created_at"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        if self.instance is not None:
            if self.instance.status in {
                BonCommandeAchat.Statut.RECU,
                BonCommandeAchat.Statut.FACTURE,
                BonCommandeAchat.Statut.ANNULE,
            } or self.instance.converted_bill_id is not None:
                raise serializers.ValidationError("Ce bon de commande est verrouillé et ne peut plus être modifié.")
            if "status" in self.initial_data and self.initial_data.get("status") != self.instance.status:
                raise serializers.ValidationError({"status": "La modification directe du statut d'un bon de commande est interdite."})
        elif "status" in self.initial_data and self.initial_data.get("status") != BonCommandeAchat.Statut.BROUILLON:
            raise serializers.ValidationError({"status": "Un bon de commande doit être créé en statut « brouillon »."})

        if "vendor" in attrs:
            valider_appartenance_entreprise(attrs["vendor"], entreprise, "vendor", "Le fournisseur")
        valider_uuid_appartenance(Entrepot, attrs.get("warehouse_id"), entreprise, "warehouse_id", "L'entrepôt")
        valider_uuid_appartenance(Etablissement, attrs.get("location_id"), entreprise, "location_id", "L'établissement")

        if attrs.get("exchange_rate", Decimal("1")) <= 0:
            raise serializers.ValidationError({"exchange_rate": "Le taux de change doit être strictement positif."})
        for champ in ("subtotal_cents", "tax_total_cents", "total_cents"):
            if attrs.get(champ, 0) < 0:
                raise serializers.ValidationError({champ: "Les montants ne peuvent pas être négatifs."})

        for ligne in attrs.get("lines") or []:
            valider_uuid_appartenance(Produit, ligne.get("product_id"), entreprise, "product_id", "Le produit")
            valider_uuid_appartenance(TauxTaxe, ligne.get("tax_rate_id"), entreprise, "tax_rate_id", "Le taux de taxe")
            valider_uuid_appartenance(CompteComptable, ligne.get("account_id"), entreprise, "account_id", "Le compte comptable")

        return attrs

    @transaction.atomic
    def create(self, validated_data):
        lignes = validated_data.pop("lines", [])
        po = BonCommandeAchat.objects.create(**validated_data)
        for ligne in lignes:
            LigneBonCommande.objects.create(purchase_order=po, **ligne)
        return po

    @transaction.atomic
    def update(self, instance, validated_data):
        lignes = validated_data.pop("lines", None)
        for attr, valeur in validated_data.items():
            setattr(instance, attr, valeur)
        instance.save()
        if lignes is not None:
            instance.lines.all().delete()
            for ligne in lignes:
                LigneBonCommande.objects.create(purchase_order=instance, **ligne)
        return instance


class ReceptionMarchandiseSerializer(serializers.ModelSerializer):
    class Meta:
        model = ReceptionMarchandise
        fields = "__all__"
        read_only_fields = ["entreprise", "journal_entry_id", "created_at"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        po = attrs.get("purchase_order", getattr(self.instance, "purchase_order", None))
        vendor = attrs.get("vendor", getattr(self.instance, "vendor", None))
        valider_appartenance_entreprise(po, entreprise, "purchase_order", "Le bon de commande")
        valider_appartenance_entreprise(vendor, entreprise, "vendor", "Le fournisseur")
        if po and vendor and po.vendor_id != vendor.id:
            raise serializers.ValidationError({"vendor": "Le fournisseur doit correspondre à celui du bon de commande."})
        valider_uuid_appartenance(Entrepot, attrs.get("warehouse_id"), entreprise, "warehouse_id", "L'entrepôt")
        if attrs.get("total_value_base_cents", 0) < 0:
            raise serializers.ValidationError({"total_value_base_cents": "La valeur reçue ne peut pas être négative."})
        return attrs


class LigneDocumentAchatSerializer(serializers.ModelSerializer):
    class Meta:
        model = LigneDocumentAchat
        fields = [
            "id",
            "product_id",
            "description",
            "quantity",
            "unit_price_cents",
            "discount_percent",
            "tax_rate_id",
            "account_id",
            "cost_center_id",
            "location_id",
            "project_id",
            "billable_customer_id",
            "subtotal_cents",
            "tax_cents",
            "total_cents",
        ]

    def validate(self, attrs: dict) -> dict:
        if attrs.get("quantity", Decimal("1")) <= 0:
            raise serializers.ValidationError({"quantity": "La quantité doit être strictement positive."})
        if attrs.get("unit_price_cents", 0) < 0:
            raise serializers.ValidationError({"unit_price_cents": "Le prix unitaire ne peut pas être négatif."})
        remise = attrs.get("discount_percent", Decimal("0"))
        if remise < 0 or remise > 100:
            raise serializers.ValidationError({"discount_percent": "La remise doit être comprise entre 0 et 100 %."})
        for champ in ("subtotal_cents", "tax_cents", "total_cents"):
            if attrs.get(champ, 0) < 0:
                raise serializers.ValidationError({champ: "Les montants de ligne ne peuvent pas être négatifs."})
        return attrs


class DocumentAchatSerializer(serializers.ModelSerializer):
    lines = LigneDocumentAchatSerializer(many=True)

    class Meta:
        model = DocumentAchat
        fields = "__all__"
        read_only_fields = ["entreprise", "paid_cents", "journal_entry_id", "created_at"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        membre = obtenir_membre_contexte(self)

        # Verrouillage strict des documents approuvés, comptabilisés, payés ou annulés
        if self.instance is not None:
            if (
                self.instance.status in STATUTS_ACHAT_VERROUILLES
                or self.instance.journal_entry_id is not None
            ):
                raise serializers.ValidationError(
                    "Ce document d'achat est verrouillé (approuvé, comptabilisé, payé ou annulé) "
                    "et ne peut plus être modifié ; utilisez un avoir fournisseur ou une extourne."
                )

            if "paid_cents" in self.initial_data and int(self.initial_data.get("paid_cents") or 0) != self.instance.paid_cents:
                raise serializers.ValidationError({"paid_cents": "Le montant payé est géré exclusivement par les paiements fournisseurs."})
            if "journal_entry_id" in self.initial_data and (
                self.initial_data.get("journal_entry_id") not in (None, "", str(self.instance.journal_entry_id or ""))
            ):
                raise serializers.ValidationError({"journal_entry_id": "La référence d'écriture comptable ne peut pas être modifiée directement."})

            if "status" in self.initial_data:
                statut_demande = self.initial_data.get("status")
                transitions_directes = {self.instance.status, DocumentAchat.Statut.A_APPROUVER}
                if statut_demande not in transitions_directes:
                    raise serializers.ValidationError(
                        {
                            "status": (
                                f"Transition directe vers « {statut_demande} » interdite : "
                                "utilisez les actions métier dédiées (approuver, paiement, annuler)."
                            )
                        }
                    )
        else:
            if "paid_cents" in self.initial_data and int(self.initial_data.get("paid_cents") or 0) != 0:
                raise serializers.ValidationError({"paid_cents": "Le montant payé initial doit être égal à 0."})
            if "journal_entry_id" in self.initial_data and self.initial_data.get("journal_entry_id") not in (None, ""):
                raise serializers.ValidationError({"journal_entry_id": "La référence d'écriture comptable ne peut pas être fournie par le client."})

            if "status" in self.initial_data:
                statut_demande = self.initial_data.get("status")
                if statut_demande not in {DocumentAchat.Statut.BROUILLON, DocumentAchat.Statut.A_APPROUVER}:
                    raise serializers.ValidationError(
                        {
                            "status": (
                                f"Création directe en statut « {statut_demande} » interdite : "
                                "créez le document en « brouillon » ou « à_approuver » puis utilisez l'action d'approbation."
                            )
                        }
                    )

        # Validation multi-entreprises des relations
        vendor = attrs.get("vendor", getattr(self.instance, "vendor", None))
        valider_appartenance_entreprise(vendor, entreprise, "vendor", "Le fournisseur")
        valider_date_document_hors_periode_verrouillee(
            entreprise,
            attrs.get("date", getattr(self.instance, "date", None)),
        )

        valider_uuid_appartenance(CompteBancaire, attrs.get("bank_account_id"), entreprise, "bank_account_id", "Le compte bancaire")
        valider_uuid_appartenance(BonCommandeAchat, attrs.get("purchase_order_id"), entreprise, "purchase_order_id", "Le bon de commande")
        valider_uuid_appartenance(Etablissement, attrs.get("location_id"), entreprise, "location_id", "L'établissement")
        valider_uuid_appartenance(CentreCout, attrs.get("cost_center_id"), entreprise, "cost_center_id", "Le centre de coût")
        valider_uuid_appartenance(Client, attrs.get("billable_customer_id"), entreprise, "billable_customer_id", "Le client refacturable")
        valider_uuid_appartenance(PieceJointe, attrs.get("attachment_id"), entreprise, "attachment_id", "La pièce jointe")

        for champ in ("subtotal_cents", "tax_total_cents", "withholding_cents", "total_cents"):
            if attrs.get(champ, 0) < 0:
                raise serializers.ValidationError({champ: "Les montants ne peuvent pas être négatifs."})

        taux = attrs.get("exchange_rate", getattr(self.instance, "exchange_rate", Decimal("1")))
        if taux <= 0:
            raise serializers.ValidationError({"exchange_rate": "Le taux de change doit être strictement positif."})

        lignes = attrs.get("lines")
        if lignes is not None:
            for ligne in lignes:
                valider_uuid_appartenance(Produit, ligne.get("product_id"), entreprise, "product_id", "Le produit")
                valider_uuid_appartenance(TauxTaxe, ligne.get("tax_rate_id"), entreprise, "tax_rate_id", "Le taux de taxe")
                valider_uuid_appartenance(CompteComptable, ligne.get("account_id"), entreprise, "account_id", "Le compte comptable")
                valider_uuid_appartenance(CentreCout, ligne.get("cost_center_id"), entreprise, "cost_center_id", "Le centre de coût")
                valider_uuid_appartenance(Etablissement, ligne.get("location_id"), entreprise, "location_id", "L'établissement")
                valider_uuid_appartenance(Projet, ligne.get("project_id"), entreprise, "project_id", "Le projet")
                valider_uuid_appartenance(Client, ligne.get("billable_customer_id"), entreprise, "billable_customer_id", "Le client refacturable")

        lignes_effectives = lignes
        if lignes_effectives is None and self.instance is not None:
            lignes_effectives = list(
                self.instance.lines.values(
                    "quantity",
                    "unit_price_cents",
                    "discount_percent",
                    "tax_rate_id",
                    "subtotal_cents",
                    "tax_cents",
                    "total_cents",
                )
            )
        lignes_effectives = lignes_effectives or []
        tax_ids = [ligne.get("tax_rate_id") for ligne in lignes_effectives if ligne.get("tax_rate_id")]
        taux_taxes = {
            str(taux.id): taux
            for taux in TauxTaxe.objects.filter(entreprise=entreprise, id__in=tax_ids)
        }
        valider_totaux_document(
            lignes_effectives,
            taux_taxes,
            sous_total_document=attrs.get("subtotal_cents", getattr(self.instance, "subtotal_cents", 0)),
            total_taxes_document=attrs.get("tax_total_cents", getattr(self.instance, "tax_total_cents", 0)),
            retenues_document=attrs.get("withholding_cents", getattr(self.instance, "withholding_cents", 0)),
            total_document=attrs.get("total_cents", getattr(self.instance, "total_cents", 0)),
        )

        # Application serveur du seuil d'approbation
        type_doc = attrs.get("type", getattr(self.instance, "type", DocumentAchat.TypeDocument.FACTURE_FOURNISSEUR))
        total_cents = attrs.get("total_cents", getattr(self.instance, "total_cents", 0))
        total_base = convertir_centimes_base_decimal(total_cents, taux)
        seuil_entreprise = int(entreprise.expense_approval_threshold_cents or 0)
        est_role_comptable = membre is not None and membre.role in ROLES_COMPTABILITE

        if type_doc != DocumentAchat.TypeDocument.BON_COMMANDE:
            if total_base > seuil_entreprise and not est_role_comptable:
                attrs["status"] = DocumentAchat.Statut.A_APPROUVER
            elif "status" in self.initial_data and self.initial_data.get("status") in {
                DocumentAchat.Statut.BROUILLON,
                DocumentAchat.Statut.A_APPROUVER,
            }:
                attrs["status"] = self.initial_data.get("status")
            elif self.instance is None:
                attrs["status"] = DocumentAchat.Statut.BROUILLON

        return attrs

    @transaction.atomic
    def create(self, validated_data):
        lignes = validated_data.pop("lines", [])
        doc = DocumentAchat.objects.create(**validated_data)
        for ligne in lignes:
            LigneDocumentAchat.objects.create(document=doc, **ligne)
        return doc

    @transaction.atomic
    def update(self, instance, validated_data):
        lignes = validated_data.pop("lines", None)
        for attr, valeur in validated_data.items():
            setattr(instance, attr, valeur)
        instance.save()
        if lignes is not None:
            instance.lines.all().delete()
            for ligne in lignes:
                LigneDocumentAchat.objects.create(document=instance, **ligne)
        return instance


class PaiementFournisseurSerializer(serializers.ModelSerializer):
    class Meta:
        model = PaiementFournisseur
        fields = "__all__"
        read_only_fields = ["entreprise", "journal_entry_id", "created_at"]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        if self.instance is not None:
            raise serializers.ValidationError(
                "Un paiement fournisseur enregistré est verrouillé ; créez un avoir fournisseur ou une extourne."
            )

        if "journal_entry_id" in self.initial_data and self.initial_data.get("journal_entry_id") not in (None, ""):
            raise serializers.ValidationError({"journal_entry_id": "La référence d'écriture comptable ne peut pas être fournie par le client."})

        vendor = attrs.get("vendor")
        valider_appartenance_entreprise(vendor, entreprise, "vendor", "Le fournisseur")
        valider_uuid_appartenance(CompteBancaire, attrs.get("bank_account_id"), entreprise, "bank_account_id", "Le compte bancaire")

        montant_total = int(attrs.get("amount_cents") or 0)
        if montant_total <= 0:
            raise serializers.ValidationError({"amount_cents": "Le montant du paiement doit être strictement positif."})
        if attrs.get("exchange_rate", Decimal("1")) <= 0:
            raise serializers.ValidationError({"exchange_rate": "Le taux de change doit être strictement positif."})

        allocations = attrs.get("allocations")
        if allocations is None:
            allocations = []
        if not isinstance(allocations, list):
            raise serializers.ValidationError({"allocations": "La liste des imputations est invalide."})

        total_alloue = 0
        parsed_allocs = []
        seen_docs = set()
        for item in allocations:
            if not isinstance(item, dict):
                raise serializers.ValidationError({"allocations": "Chaque imputation doit être un objet."})
            raw_doc_id = item.get("documentId") or item.get("document_id")
            raw_amount = item.get("amountCents") if "amountCents" in item else item.get("amount_cents")
            try:
                doc_uuid = uuid.UUID(str(raw_doc_id))
            except (ValueError, TypeError) as exc:
                raise serializers.ValidationError({"allocations": "Identifiant de document d'achat invalide dans les imputations."}) from exc
            try:
                alloc_cents = int(raw_amount)
            except (ValueError, TypeError) as exc:
                raise serializers.ValidationError({"allocations": "Montant d'imputation invalide."}) from exc
            if alloc_cents <= 0:
                raise serializers.ValidationError({"allocations": "Chaque montant imputé doit être strictement positif."})
            if doc_uuid in seen_docs:
                raise serializers.ValidationError({"allocations": "Un même document ne peut pas être imputé plusieurs fois dans le même paiement."})
            seen_docs.add(doc_uuid)
            total_alloue += alloc_cents
            parsed_allocs.append((doc_uuid, alloc_cents))

        if total_alloue > montant_total:
            raise serializers.ValidationError({"allocations": "Le total imputé dépasse le montant du paiement."})

        # Pré-contrôle des documents cibles (le verrouillage select_for_update est refait dans create)
        for doc_uuid, alloc_cents in parsed_allocs:
            doc = DocumentAchat.objects.filter(id=doc_uuid, entreprise=entreprise).first()
            if doc is None:
                raise serializers.ValidationError(
                    {"allocations": f"Document d'achat {doc_uuid} introuvable dans l'entreprise active."}
                )
            if vendor and doc.vendor_id != vendor.id:
                raise serializers.ValidationError(
                    {"allocations": f"Le document {doc.number} n'appartient pas au fournisseur sélectionné."}
                )
            if doc.type == DocumentAchat.TypeDocument.BON_COMMANDE:
                raise serializers.ValidationError(
                    {"allocations": f"Un bon de commande ({doc.number}) ne peut pas recevoir de paiement direct."}
                )
            if doc.status in STATUTS_ACHAT_NON_PAYABLES:
                raise serializers.ValidationError(
                    {
                        "allocations": (
                            f"Le document {doc.number} (statut « {doc.status} ») ne peut pas recevoir de paiement "
                            "avant son approbation explicite."
                        )
                    }
                )
            net_du = max(0, doc.total_cents - (doc.withholding_cents or 0))
            reste_du = max(0, net_du - doc.paid_cents)
            if alloc_cents > reste_du:
                raise serializers.ValidationError(
                    {"allocations": f"Le montant imputé ({alloc_cents}) dépasse le solde dû ({reste_du}) sur {doc.number}."}
                )

        attrs["_parsed_allocations"] = parsed_allocs
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        parsed_allocs = validated_data.pop("_parsed_allocations", [])
        entreprise = validated_data["entreprise"]
        vendor = validated_data["vendor"]

        allocations_normalisees = []
        if parsed_allocs:
            doc_ids = [doc_uuid for doc_uuid, _ in parsed_allocs]
            docs_map = {
                doc.id: doc
                for doc in DocumentAchat.objects.select_for_update().filter(entreprise=entreprise, id__in=doc_ids)
            }
            for doc_uuid, alloc_cents in parsed_allocs:
                doc = docs_map.get(doc_uuid)
                if doc is None or doc.vendor_id != vendor.id:
                    raise serializers.ValidationError({"allocations": "Document d'achat introuvable ou incohérent."})
                if doc.type == DocumentAchat.TypeDocument.BON_COMMANDE or doc.status in STATUTS_ACHAT_NON_PAYABLES:
                    raise serializers.ValidationError(
                        {"allocations": f"Le document {doc.number} doit être explicitement approuvé avant paiement."}
                    )
                net_du = max(0, doc.total_cents - (doc.withholding_cents or 0))
                reste_du = max(0, net_du - doc.paid_cents)
                if alloc_cents > reste_du:
                    raise serializers.ValidationError(
                        {"allocations": f"Le montant imputé dépasse le solde restant sur {doc.number}."}
                    )
                doc.paid_cents += alloc_cents
                doc.status = (
                    DocumentAchat.Statut.PAYEE
                    if doc.paid_cents >= net_du
                    else DocumentAchat.Statut.PARTIELLEMENT_PAYEE
                )
                doc.save(update_fields=["paid_cents", "status"])
                allocations_normalisees.append(
                    {
                        "documentId": str(doc.id),
                        "documentNumber": doc.number,
                        "amountCents": alloc_cents,
                    }
                )

        validated_data["allocations"] = allocations_normalisees
        return PaiementFournisseur.objects.create(**validated_data)


class NoteFraisEmployeSerializer(serializers.ModelSerializer):
    class Meta:
        model = NoteFraisEmploye
        fields = "__all__"
        read_only_fields = [
            "entreprise",
            "status",
            "accrual_entry_id",
            "reimbursement_entry_id",
            "reimbursed_bank_account_id",
            "reimbursed_at",
            "created_at",
        ]

    def validate(self, attrs: dict) -> dict:
        entreprise = obtenir_entreprise_contexte(self)
        if self.instance is not None:
            if self.instance.status in {
                NoteFraisEmploye.Statut.APPROUVEE,
                NoteFraisEmploye.Statut.REMBOURSEE,
                NoteFraisEmploye.Statut.REFUSEE,
            }:
                raise serializers.ValidationError(
                    "Cette note de frais est déjà traitée et verrouillée."
                )
            if "status" in self.initial_data and self.initial_data.get("status") not in {
                self.instance.status,
                NoteFraisEmploye.Statut.SOUMISE,
            }:
                raise serializers.ValidationError(
                    {"status": "Modification directe de statut interdite : utilisez les actions approuver / refuser / rembourser."}
                )
        else:
            if "status" in self.initial_data and self.initial_data.get("status") not in {
                NoteFraisEmploye.Statut.BROUILLON,
                NoteFraisEmploye.Statut.SOUMISE,
            }:
                raise serializers.ValidationError(
                    {"status": "Une note de frais ne peut être créée qu'en statut « brouillon » ou « soumise »."}
                )
            if "status" in self.initial_data:
                attrs["status"] = self.initial_data.get("status")

        valider_uuid_appartenance(Employe, attrs.get("employee_id"), entreprise, "employee_id", "L'employé")
        valider_uuid_appartenance(CompteComptable, attrs.get("category_account_id"), entreprise, "category_account_id", "Le compte de charge")
        valider_uuid_appartenance(TauxTaxe, attrs.get("tax_rate_id"), entreprise, "tax_rate_id", "Le taux de taxe")
        valider_uuid_appartenance(Projet, attrs.get("project_id"), entreprise, "project_id", "Le projet")

        if attrs.get("subtotal_cents", 0) < 0 or attrs.get("tax_cents", 0) < 0:
            raise serializers.ValidationError("Les montants de la note de frais ne peuvent pas être négatifs.")
        if "total_cents" in attrs and attrs["total_cents"] <= 0:
            raise serializers.ValidationError({"total_cents": "Le montant total doit être strictement positif."})
        return attrs
