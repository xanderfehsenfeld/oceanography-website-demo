from django.contrib import admin

from .models import DriftForecast, LiveOceanDrifterForecast

admin.site.register(LiveOceanDrifterForecast)


@admin.register(DriftForecast)
class DriftForecastAdmin(admin.ModelAdmin):
    list_display = ["tracks_filename", "start", "archived_at"]
    list_filter = ["tracks_filename"]
