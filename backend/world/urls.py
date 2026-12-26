from django.urls import path

from . import views
from .ask.views import ask, plumes

urlpatterns = [
    path('forecast/drifters/<str:tracks_filename>-<str:times_filename>',
         views.forecast_drifters, name='forecast-drifters'),
    path('ask', ask, name='ask'),
    path('ask/plumes', plumes, name='ask-plumes'),
]
