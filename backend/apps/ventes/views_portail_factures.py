"""Vues DRF pour la configuration marchande et le portail client de paiement en ligne des factures."""
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.utilisateurs.models import MembreEntreprise
from apps.noyau.permissions import EstMembreEntreprise
from .models import ConfigPasserelleFacturesEntreprise
from .services_paiement_facture import (
    capturer_paypal_facture_publique,
    construire_adaptateur_paypal_entreprise,
    construire_adaptateur_stripe_entreprise,
    enregistrer_config_marchand_passerelles,
    obtenir_ou_creer_config_passerelles,
    preparer_session_paiement_facture,
    resoudre_donnees_portail_facture_par_token,
    serialiser_config_marchand_passerelles,
    traiter_webhook_paiement_facture,
)


def _serialiser_paiement_facture(paiement) -> dict:
    return {
        "id": str(paiement.id),
        "transactionReference": paiement.transaction_reference,
        "documentId": str(paiement.document_id),
        "customerId": str(paiement.customer_id),
        "paymentMethod": paiement.payment_method,
        "gatewayCode": paiement.gateway_code,
        "providerTransactionId": paiement.provider_transaction_id,
        "amountCents": int(paiement.amount_cents),
        "currency": paiement.currency,
        "status": paiement.status,
        "paymentSubBrand": paiement.payment_sub_brand or "",
        "paymentLast4": paiement.payment_last4 or "",
        "walletType": paiement.wallet_type or "",
        "encaissementId": str(paiement.encaissement_id) if paiement.encaissement_id else None,
        "paidAt": paiement.paid_at.isoformat() if paiement.paid_at else None,
        "refundedAt": paiement.refunded_at.isoformat() if paiement.refunded_at else None,
        "failureReason": paiement.failure_reason or "",
        "refundReason": paiement.refund_reason or "",
    }


def _url_base_requete(request) -> str:
    try:
        return request.build_absolute_uri("/").rstrip("/")
    except Exception:
        return ""


class ConfigPasserellesFacturesView(APIView):
    """Lecture et mise à jour des passerelles Stripe / PayPal d'une entreprise (Propriétaire ou Admin)."""

    permission_classes = [EstMembreEntreprise]
    ROLES_ADMIN_PASSERELLES = {
        MembreEntreprise.Role.PROPRIETAIRE,
        MembreEntreprise.Role.ADMINISTRATEUR,
    }

    def _verifier_acces(self, request):
        membre = getattr(request, "membre_entreprise", None)
        if not membre or membre.role not in self.ROLES_ADMIN_PASSERELLES:
            return None
        return membre.entreprise

    def get(self, request):
        entreprise = self._verifier_acces(request)
        if not entreprise:
            return Response(
                {"detail": "Seuls le propriétaire ou l'administrateur peuvent consulter cette configuration."},
                status=status.HTTP_403_FORBIDDEN,
            )
        config = obtenir_ou_creer_config_passerelles(entreprise)
        return Response(
            {
                "ok": True,
                "config": serialiser_config_marchand_passerelles(
                    config, base_url=_url_base_requete(request)
                ),
            }
        )

    def put(self, request):
        return self._enregistrer(request)

    def patch(self, request):
        return self._enregistrer(request)

    def _enregistrer(self, request):
        entreprise = self._verifier_acces(request)
        if not entreprise:
            return Response(
                {"detail": "Seuls le propriétaire ou l'administrateur peuvent modifier ces paramètres."},
                status=status.HTTP_403_FORBIDDEN,
            )
        body = request.data if isinstance(request.data, dict) else {}
        try:
            config = enregistrer_config_marchand_passerelles(
                entreprise=entreprise,
                donnees=body,
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        return Response(
            {
                "ok": True,
                "config": serialiser_config_marchand_passerelles(
                    config, base_url=_url_base_requete(request)
                ),
            }
        )


class PortailFacturePubliqueView(APIView):
    """Consultation publique sécurisée d'une facture via son share_token."""

    permission_classes = [permissions.AllowAny]

    def get(self, request, share_token):
        try:
            donnees = resoudre_donnees_portail_facture_par_token(str(share_token))
        except LookupError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        except PermissionError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_403_FORBIDDEN)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"ok": True, **donnees})


class PortailFactureSessionEnLigneView(APIView):
    """Initialise un PaymentIntent Stripe ou une commande PayPal v2 pour une facture publique."""

    permission_classes = [permissions.AllowAny]

    def post(self, request, share_token):
        body = request.data if isinstance(request.data, dict) else {}
        method_code = str(body.get("paymentMethod") or body.get("method") or "").strip().lower()
        amount_cents = body.get("amountCents")
        if amount_cents is None:
            amount_cents = body.get("amount_cents")
        customer_email = str(body.get("customerEmail") or body.get("email") or "").strip()
        idempotency_key = (
            body.get("idempotencyKey")
            or request.headers.get("Idempotency-Key")
            or ""
        )

        try:
            paiement, session_gw = preparer_session_paiement_facture(
                share_token=str(share_token),
                method_code=method_code,
                amount_cents=amount_cents,
                customer_email=customer_email,
                idempotency_key=idempotency_key,
            )
        except LookupError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        except PermissionError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_403_FORBIDDEN)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except RuntimeError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)

        if not session_gw.configured or not session_gw.ok:
            return Response(
                {
                    "detail": session_gw.message or "Passerelle non configurée pour cette facture.",
                    "configured": False,
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        return Response(
            {
                "ok": True,
                "payment": _serialiser_paiement_facture(paiement),
                "session": {
                    "gatewayCode": session_gw.gateway_code,
                    "configured": session_gw.configured,
                    "clientSecret": session_gw.client_secret,
                    "publishableKey": session_gw.publishable_key,
                    "providerOrderId": session_gw.provider_order_id,
                    "providerTransactionId": session_gw.provider_transaction_id,
                    "checkoutUrl": session_gw.checkout_url,
                    "amountCents": session_gw.amount_cents,
                    "currency": session_gw.currency,
                    "transactionReference": paiement.transaction_reference,
                    "message": session_gw.message,
                },
            }
        )


class PortailFactureCapturerPayPalView(APIView):
    """Capture côté serveur une commande PayPal v2 approuvée par le client d'une facture."""

    permission_classes = [permissions.AllowAny]

    def post(self, request, share_token):
        body = request.data if isinstance(request.data, dict) else {}
        order_id = str(body.get("orderId") or body.get("providerOrderId") or "").strip()
        tx_ref = str(body.get("transactionReference") or "").strip()
        if not order_id:
            return Response(
                {"detail": "Identifiant de commande PayPal (orderId) requis."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            paiement_maj, idempotent = capturer_paypal_facture_publique(
                share_token=str(share_token),
                order_id=order_id,
                transaction_reference=tx_ref,
            )
        except LookupError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        except PermissionError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_403_FORBIDDEN)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except RuntimeError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)

        portail = resoudre_donnees_portail_facture_par_token(str(share_token))
        return Response(
            {
                "ok": True,
                "idempotent": idempotent,
                "payment": _serialiser_paiement_facture(paiement_maj),
                "portal": portail,
            }
        )


class WebhookStripeFacturesView(APIView):
    """Webhook Stripe signé par entreprise pour le règlement automatique des factures clients."""

    authentication_classes = []
    permission_classes = [permissions.AllowAny]

    def post(self, request, company_id):
        config = ConfigPasserelleFacturesEntreprise.objects.filter(
            entreprise_id=company_id
        ).first()
        if not config:
            return Response(
                {"detail": "Configuration Stripe introuvable pour cette entreprise."},
                status=status.HTTP_404_NOT_FOUND,
            )

        adaptateur = construire_adaptateur_stripe_entreprise(config)
        try:
            evenement = adaptateur.analyser_webhook(request.body, request.headers)
        except PermissionError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_401_UNAUTHORIZED)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        try:
            res = traiter_webhook_paiement_facture(
                company_id=str(company_id),
                evenement=evenement,
                raw_body=request.body,
            )
        except LookupError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        paiement_maj = res.get("payment")
        return Response(
            {
                "ok": True,
                "duplicate": bool(res.get("duplicate")),
                "ignored": bool(res.get("ignored")),
                "idempotent": bool(res.get("idempotent")),
                "payment": _serialiser_paiement_facture(paiement_maj) if paiement_maj else None,
            }
        )


class WebhookPayPalFacturesView(APIView):
    """Webhook PayPal Orders v2 vérifié par entreprise pour le règlement des factures clients."""

    authentication_classes = []
    permission_classes = [permissions.AllowAny]

    def post(self, request, company_id):
        config = ConfigPasserelleFacturesEntreprise.objects.filter(
            entreprise_id=company_id
        ).first()
        if not config:
            return Response(
                {"detail": "Configuration PayPal introuvable pour cette entreprise."},
                status=status.HTTP_404_NOT_FOUND,
            )

        adaptateur = construire_adaptateur_paypal_entreprise(config)
        try:
            evenement = adaptateur.analyser_webhook(request.body, request.headers)
        except PermissionError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_401_UNAUTHORIZED)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except RuntimeError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)

        try:
            res = traiter_webhook_paiement_facture(
                company_id=str(company_id),
                evenement=evenement,
                raw_body=request.body,
            )
        except LookupError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        paiement_maj = res.get("payment")
        return Response(
            {
                "ok": True,
                "duplicate": bool(res.get("duplicate")),
                "ignored": bool(res.get("ignored")),
                "idempotent": bool(res.get("idempotent")),
                "payment": _serialiser_paiement_facture(paiement_maj) if paiement_maj else None,
            }
        )
