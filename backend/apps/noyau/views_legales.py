from django.views.generic import TemplateView


class PolitiqueConfidentialiteView(TemplateView):
    template_name = "confidentialite.html"

    def get(self, request, *args, **kwargs):
        response = super().get(request, *args, **kwargs)
        response["Cache-Control"] = "no-store"
        return response
