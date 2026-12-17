"""Vues REST dédiées aux dons / soutiens à la plateforme ClairLivre (7 moyens manuels, Stripe & PayPal)."""
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.utilisateurs.models import MembreEntreprise
from apps.utilisateurs.services_telephone import extraire_ip_cliente
from .models import DonPlateforme
from .passerelles_paiement import (
    PayPalOrdersAdapter,
    StripePaymentElementAdapter,
    obtenir_config_publique_passerelles,
)
from .services_dons import (
    capturer_commande_paypal_don,
    creer_don_plateforme,
    preparer_session_passerelle_don,
    serialiser_don_plateforme,
    traiter_webhook_don,
)


def _resoudre_entreprise_optionnelle(request, company_id: str | None = None):
    if not (request.user and request.user.is_authenticated):
        return None
    cid = (
        str(company_id or "").strip()
        or str(request.headers.get("X-Company-Id") or "").strip()
    )
    qs = MembreEntreprise.objects.select_related("entreprise").filter(
        utilisateur=request.user, is_active=True
    )
    if cid:
        membre = qs.filter(entreprise_id=cid).first()
    elif getattr(request.user, "last_active_company_id", None):
        membre = qs.filter(entreprise=request.user.last_active_company).first()
    else:
        membre = qs.first()
    return membre.entreprise if membre else None


class DonPlateformePasserellesView(APIView):
    """Retourne les indicateurs publics (sans secret) des passerelles disponibles pour les dons."""

    permission_classes = [permissions.AllowAny]

    def get(self, _request):
        return Response({"ok": True, "onlineGateways": obtenir_config_publique_passerelles()})


class DonPlateformeCreerView(APIView):
    """Crée un don plateforme (manuel ou en ligne) — accessible aux visiteurs et aux comptes connectés."""

    permission_classes = [permissions.AllowAny]

    def post(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        amount_cents = body.get("amountCents")
        if amount_cents is None:
            amount_cents = body.get("amount_cents")
        payment_method = str(
            body.get("paymentMethod") or body.get("payment_method") or ""
        ).strip().lower()
        currency = str(body.get("currency") or "USD").strip().upper()
        donor_name = str(body.get("donorName") or "").strip()
        donor_email = str(body.get("donorEmail") or "").strip()
        company_name = str(body.get("companyName") or "").strip()
        message = str(body.get("message") or "").strip()
        proof_reference = str(body.get("proofReference") or "").strip()

        entreprise = _resoudre_entreprise_optionnelle(request, body.get("companyId"))
        if request.user and request.user.is_authenticated:
            if not donor_name:
                donor_name = (request.user.full_name or request.user.email or "").strip()
            if not donor_email:
                donor_email = (request.user.email or "").strip()

        try:
            don = creer_don_plateforme(
                amount_cents=amount_cents,
                currency=currency,
                payment_method=payment_method,
                donor_name=donor_name,
                donor_email=donor_email,
                company_name=company_name,
                message=message,
                proof_reference=proof_reference,
                entreprise=entreprise,
                utilisateur=request.user if request.user.is_authenticated else None,
                source_ip=extraire_ip_cliente(request),
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        return Response(
            {
                "ok": True,
                "donation": serialiser_don_plateforme(don),
                "onlineGateways": obtenir_config_publique_passerelles(),
            },
            status=status.HTTP_201_CREATED,
        )


class DonPlateformeStatutView(APIView):
    """Consulte l'état serveur d'un don par référence."""

    permission_classes = [permissions.AllowAny]

    def get(self, _request, tx_ref: str):
        don = DonPlateforme.objects.filter(transaction_reference=str(tx_ref).strip()).first()
        if not don:
            return Response({"detail": "Don introuvable."}, status=status.HTTP_404_NOT_FOUND)
        return Response(
            {
                "ok": True,
                "donation": serialiser_don_plateforme(don),
                "onlineGateways": obtenir_config_publique_passerelles(),
            }
        )


class DonPlateformeSessionEnLigneView(APIView):
    """Initialise une session Stripe PaymentIntent ou PayPal Orders v2 pour un don plateforme."""

    permission_classes = [permissions.AllowAny]

    def post(self, request, tx_ref: str):
        body = request.data if isinstance(request.data, dict) else {}
        method_code = str(body.get("paymentMethod") or body.get("method") or "").strip().lower()
        customer_email = str(body.get("customerEmail") or body.get("email") or "").strip()
        don = DonPlateforme.objects.filter(transaction_reference=str(tx_ref).strip()).first()
        if not don:
            return Response({"detail": "Don introuvable."}, status=status.HTTP_404_NOT_FOUND)

        try:
            don_maj, session_gw = preparer_session_passerelle_don(
                don=don,
                method_code=method_code,
                customer_email=customer_email,
            )
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except RuntimeError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)

        if not session_gw.configured or not session_gw.ok:
            return Response(
                {
                    "ok": False,
                    "configured": False,
                    "gateway": session_gw.gateway_code,
                    "detail": session_gw.message,
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        return Response(
            {
                "ok": True,
                "configured": True,
                "gateway": session_gw.gateway_code,
                "clientSecret": session_gw.client_secret,
                "publishableKey": session_gw.publishable_key,
                "providerOrderId": session_gw.provider_order_id,
                "checkoutUrl": session_gw.checkout_url,
                "amountCents": session_gw.amount_cents,
                "currency": session_gw.currency,
                "donation": serialiser_don_plateforme(don_maj),
            }
        )


class DonPlateformeCapturerPayPalView(APIView):
    """Capture côté serveur une commande PayPal v2 approuvée pour un don."""

    permission_classes = [permissions.AllowAny]

    def post(self, request, tx_ref: str):
        body = request.data if isinstance(request.data, dict) else {}
        order_id = str(body.get("orderId") or body.get("providerOrderId") or "").strip()
        if not order_id:
            return Response(
                {"detail": "orderId est requis."}, status=status.HTTP_400_BAD_REQUEST
            )
        don = DonPlateforme.objects.filter(transaction_reference=str(tx_ref).strip()).first()
        if not don:
            return Response({"detail": "Don introuvable."}, status=status.HTTP_404_NOT_FOUND)

        try:
            don_maj, idempotent = capturer_commande_paypal_don(don=don, order_id=order_id)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except RuntimeError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)

        return Response(
            {
                "ok": True,
                "idempotent": idempotent,
                "donation": serialiser_don_plateforme(don_maj),
            }
        )


class WebhookStripeDonsView(APIView):
    """Webhook Stripe signé (Stripe-Signature + idempotence) dédié aux dons plateforme."""

    authentication_classes = []
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        adaptateur = StripePaymentElementAdapter()
        try:
            evenement = adaptateur.analyser_webhook(request.body, request.headers)
        except PermissionError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_401_UNAUTHORIZED)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        try:
            res = traiter_webhook_don(evenement=evenement, raw_body=request.body)
        except LookupError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        don_maj = res.get("donation")
        return Response(
            {
                "ok": True,
                "duplicate": bool(res.get("duplicate")),
                "ignored": bool(res.get("ignored")),
                "idempotent": bool(res.get("idempotent")),
                "donation": serialiser_don_plateforme(don_maj) if don_maj else None,
            }
        )


class WebhookPayPalDonsView(APIView):
    """Webhook PayPal Orders v2 vérifié cryptographiquement pour les dons plateforme."""

    authentication_classes = []
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        adaptateur = PayPalOrdersAdapter()
        try:
            evenement = adaptateur.analyser_webhook(request.body, request.headers)
        except PermissionError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_401_UNAUTHORIZED)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except RuntimeError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)

        try:
            res = traiter_webhook_don(evenement=evenement, raw_body=request.body)
        except LookupError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        except ValueError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        don_maj = res.get("donation")
        return Response(
            {
                "ok": True,
                "duplicate": bool(res.get("duplicate")),
                "ignored": bool(res.get("ignored")),
                "idempotent": bool(res.get("idempotent")),
                "donation": serialiser_don_plateforme(don_maj) if don_maj else None,
            }
        )
