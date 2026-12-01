from django.conf import settings
from django.conf.urls.static import static
from django.urls import path, re_path, include
from django.views.static import serve
from django.views.generic import TemplateView
from django.views.decorators.cache import never_cache

urlpatterns = [
    path(
        "manifest.json",
        TemplateView.as_view(
            template_name="manifest.json",
            content_type="application/manifest+json",
        ),
        name="manifest.json",
    ),
    # Never cache the service worker, so a new version is picked up straight away.
    path(
        "sw.js",
        never_cache(
            TemplateView.as_view(
                template_name="sw.js",
                content_type="application/javascript",
            )
        ),
        name="sw.js",
    ),
    # Shown by the service worker when a page is not saved and the network is down.
    path(
        "offline/",
        TemplateView.as_view(template_name="offline.html"),
        name="offline",
    ),
    # Portfolio uploads. WhiteNoise only serves static files, so media is
    # served here; it works with DEBUG on or off.
    re_path(r"^media/(?P<path>.*)$", serve, {"document_root": settings.MEDIA_ROOT}),
    path("", include("TechApp.urls")),
] + static(settings.STATIC_URL, document_root=settings.STATIC_ROOT)
