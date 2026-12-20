"""Recherche publique de fiches produit auprès de sources externes."""
import re
from urllib.parse import urlsplit

import requests
from django.http import JsonResponse
from django.views.decorators.http import require_GET


_CHAMPS_OPEN_FOOD_FACTS = (
    "code,product_name,product_name_fr,generic_name,generic_name_fr,brands,categories,"
    "image_front_small_url,image_front_url,image_url"
)


def _charger_json_externe(url: str, params: dict | None = None) -> dict | None:
    try:
        response = requests.get(
            url,
            params=params,
            timeout=6,
            headers={
                "User-Agent": "ClairLivre/1.0 (https://www.clairlivre.com)",
                "Accept": "application/json",
            },
        )
        if not response.ok:
            return None
        payload = response.json()
        return payload if isinstance(payload, dict) else None
    except (requests.RequestException, ValueError):
        return None


def _url_image_https(valeur) -> str | None:
    if not isinstance(valeur, str) or not valeur.strip() or len(valeur) > 1024:
        return None
    try:
        parsed = urlsplit(valeur.strip())
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
            return None
        return parsed.geturl()
    except ValueError:
        return None


def _cle_gs1_valide(code: str) -> bool:
    if not code.isdigit() or len(code) < 2:
        return False
    corps = code[:-1]
    somme = sum(
        int(ch) * (3 if idx % 2 == 0 else 1)
        for idx, ch in enumerate(reversed(corps))
    )
    attendue = (10 - (somme % 10)) % 10
    return attendue == int(code[-1])


def _format_code_barres(code: str) -> str | None:
    if not code:
        return None
    formats = {13: "EAN13", 12: "UPC_A", 8: "EAN8", 14: "ITF14"}
    if code.isdigit() and len(code) in formats and _cle_gs1_valide(code):
        return formats[len(code)]
    return "CODE128"


def _normaliser_open_food_facts(item: dict) -> dict | None:
    name = str(
        item.get("product_name_fr")
        or item.get("product_name")
        or item.get("generic_name_fr")
        or item.get("generic_name")
        or ""
    ).strip()
    if not name:
        return None
    code = re.sub(r"[\s-]+", "", str(item.get("code") or "")).strip()
    brand = str(item.get("brands") or "").split(",", 1)[0].strip()[:120]
    category = str(item.get("categories") or "").split(",", 1)[0].strip()
    category = re.sub(r"^[a-z]{2}:", "", category, flags=re.IGNORECASE)[:120]
    return {
        "id": f"off_{code or re.sub(r'[^a-z0-9]+', '_', name.lower())[:32]}",
        "source": "Open Food Facts",
        "name": name[:240],
        "brand": brand or None,
        "category": category or None,
        "imageUrl": (
            _url_image_https(item.get("image_front_url"))
            or _url_image_https(item.get("image_front_small_url"))
            or _url_image_https(item.get("image_url"))
        ),
        "barcode": code or None,
        "barcodeFormat": _format_code_barres(code) if code else None,
    }


def _normaliser_dummyjson(item: dict) -> dict | None:
    name = str(item.get("title") or "").strip()
    if not name:
        return None
    meta = item.get("meta") if isinstance(item.get("meta"), dict) else {}
    barcode = re.sub(r"[\s-]+", "", str(meta.get("barcode") or "")).strip()
    try:
        price = float(item.get("price"))
    except (TypeError, ValueError):
        price = 0
    images = item.get("images") if isinstance(item.get("images"), list) else []
    image_url = _url_image_https(item.get("thumbnail"))
    if not image_url and images:
        image_url = _url_image_https(images[0])
    return {
        "id": f"dj_{item.get('id') or re.sub(r'[^a-z0-9]+', '_', name.lower())[:24]}",
        "source": "DummyJSON",
        "name": name[:240],
        "brand": str(item.get("brand") or "").strip()[:120] or None,
        "category": str(item.get("category") or "").strip()[:120] or None,
        "imageUrl": image_url,
        "barcode": barcode or None,
        "barcodeFormat": _format_code_barres(barcode) if barcode else None,
        "priceUsd": price if price > 0 else None,
    }


def _reponse_produit(code: str, payload: dict) -> dict:
    product = _normaliser_open_food_facts({**payload, "code": code})
    return product


@require_GET
def rechercher_produits_en_ligne(request):
    query = request.GET.get("q", "").strip()
    if len(query) < 2 or len(query) > 120:
        return JsonResponse(
            {
                "ok": False,
                "error": "Veuillez saisir un terme de recherche de 2 à 120 caractères.",
                "results": [],
            },
            status=400,
        )

    dummy = _charger_json_externe(
        "https://dummyjson.com/products/search",
        {"q": query, "limit": 8},
    )
    open_food_facts = _charger_json_externe(
        "https://world.openfoodfacts.org/cgi/search.pl",
        {
            "search_terms": query,
            "search_simple": "1",
            "action": "process",
            "json": "1",
            "page_size": "8",
            "fields": _CHAMPS_OPEN_FOOD_FACTS,
        },
    )

    results = []
    seen = set()
    for payload, normaliser in (
        (dummy, _normaliser_dummyjson),
        (open_food_facts, _normaliser_open_food_facts),
    ):
        items = payload.get("products") if payload else None
        if not isinstance(items, list):
            continue
        for item in items:
            if not isinstance(item, dict):
                continue
            product = normaliser(item)
            if not product:
                continue
            identity = f"bc:{product['barcode']}" if product.get("barcode") else f"nm:{product['name'].lower()}"
            if identity not in seen:
                seen.add(identity)
                results.append(product)

    warnings = []
    if dummy is None or not isinstance(dummy.get("products"), list):
        warnings.append("DummyJSON temporairement indisponible.")
    if open_food_facts is None or not isinstance(open_food_facts.get("products"), list):
        warnings.append("Open Food Facts temporairement indisponible.")

    return JsonResponse(
        {"ok": True, "query": query, "results": results[:16], "warnings": warnings}
    )


@require_GET
def rechercher_produit_par_code_barres_en_ligne(request, code: str):
    code = re.sub(r"[\s-]+", "", code).strip()
    if not re.fullmatch(r"\d{8,14}", code):
        return JsonResponse(
            {"ok": False, "error": "Le code-barres doit contenir entre 8 et 14 chiffres."},
            status=400,
        )

    payload = _charger_json_externe(
        f"https://world.openfoodfacts.org/api/v2/product/{code}.json",
        {"fields": _CHAMPS_OPEN_FOOD_FACTS},
    )
    if payload is None:
        return JsonResponse(
            {
                "ok": False,
                "error": "Impossible de joindre Open Food Facts pour le moment.",
            },
            status=502,
        )
    product_data = payload.get("product")
    if payload.get("status") != 1 or not isinstance(product_data, dict):
        return JsonResponse(
            {"ok": False, "error": f"Aucun produit trouvé pour le code-barres {code}."},
            status=404,
        )
    product = _reponse_produit(code, product_data)
    if not product:
        return JsonResponse(
            {"ok": False, "error": f"Fiche produit incomplète pour le code-barres {code}."},
            status=404,
        )
    return JsonResponse({"ok": True, "product": product})
