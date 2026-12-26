import json
import logging
import re
from functools import wraps
from itertools import chain

import requests
from django.conf import settings
from django.db.models import F
from django.http import HttpResponse, JsonResponse, StreamingHttpResponse
from django.utils import timezone
from django.utils.cache import patch_vary_headers
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from world.models import AskUsage

from .gemini import AskError, answer, models
from .outlines import plumes_json
from .rivers import RIVERS
from .scenes import without_marks

logger = logging.getLogger(__name__)

MAX_MESSAGES = 11
MAX_CHARACTERS = {"user": 1000, "assistant": 12000}
MAX_CONTEXT = 3000
STREAM = "application/x-ndjson"
# The website, its deploy previews, and one built on a developer's computer
WEBSITE = re.compile(
    r"https://([a-z0-9-]+--)?dreamy-dragon-8b4e86\.netlify\.app|http://(localhost|127\.0\.0\.1)(:\d+)?")


def _conversation(body):
    """The messages and context in a request, or None if it is not one"""
    try:
        request = json.loads(body)
        messages, context = request["messages"], request.get("context", "")
        valid = (
            isinstance(context, str) and len(context) <= MAX_CONTEXT and
            0 < len(messages) <= MAX_MESSAGES
            and messages[-1]["role"] == "user"
            and all(isinstance(m["text"], str) and m["text"].strip()
                    and len(m["text"]) <= MAX_CHARACTERS[m["role"]] for m in messages))
    except (ValueError, KeyError, TypeError, IndexError, AttributeError):
        return None
    return (messages, context) if valid else None


def _count_question() -> bool:
    """Count a question against today's limit; False when it is used up"""
    today = timezone.now().date()
    AskUsage.objects.get_or_create(day=today)
    return bool(AskUsage.objects.filter(
        day=today, questions__lt=settings.ASK_DAILY_LIMIT
    ).update(questions=F("questions") + 1))


def _lines(events):
    """The events, one JSON object a line. The status has been sent by now,
    so what goes wrong is the last line."""
    try:
        for event in events:
            yield json.dumps(event) + "\n"
        yield json.dumps({"done": True}) + "\n"
    except AskError as error:
        yield json.dumps({"error": str(error)}) + "\n"
    except Exception:
        logger.exception("An answer broke off")
        yield json.dumps({"error": "The assistant is not working right now."}) + "\n"


def _whole(events) -> dict:
    """The answer in one piece, for a page that does not read it as it comes"""
    text, used = "", []
    for event in events:
        if "tool" in event:
            used.append(event["tool"])
        if "reset" in event:
            text = ""
        text += event.get("text", "")
    return {"answer": without_marks(text).strip(), "tools": used}


def for_the_website(view):
    """Lets the website's pages ask from the reader's browser. Through its host,
    Netlify, an answer is cut off after 30 seconds."""
    @wraps(view)
    def wrapped(request):
        origin = request.headers.get("Origin", "")
        # The browser asks first whether it may
        response = HttpResponse(status=204) if request.method == "OPTIONS" else view(request)
        patch_vary_headers(response, ["Origin"])
        if WEBSITE.fullmatch(origin):
            response["Access-Control-Allow-Origin"] = origin
            response["Access-Control-Allow-Headers"] = "Content-Type"
            response["Access-Control-Max-Age"] = "86400"
        return response
    return wrapped


# No cookies or accounts are involved, so there is no session to protect
@csrf_exempt
@for_the_website
@require_http_methods(["GET", "POST"])
def ask(request):
    enabled = bool(models())
    if request.method == "GET":
        return JsonResponse({"enabled": enabled})
    if not enabled:
        return JsonResponse({"error": "The assistant is not switched on."}, status=503)

    conversation = _conversation(request.body)
    if conversation is None:
        return JsonResponse({"error": "Ask a question of up to 1000 characters."}, status=400)
    if not _count_question():
        return JsonResponse(
            {"error": "The assistant has answered all it can today. Try again tomorrow."},
            status=429)
    try:
        events = answer(*conversation)
        if STREAM not in request.headers.get("Accept", ""):
            return JsonResponse(_whole(events))
        # What goes wrong before there is anything to send has its own status
        first = next(events)
    except AskError as error:
        return JsonResponse({"error": str(error)}, status=error.status)
    response = StreamingHttpResponse(_lines(chain([first], events)), content_type=STREAM)
    # Neither our own middleware nor a proxy is to collect or compress it
    response["Content-Encoding"] = "identity"
    response["Cache-Control"] = "no-store, no-transform"
    response["X-Accel-Buffering"] = "no"
    return response


@require_http_methods(["GET"])
def plumes(request):
    """River plumes in the latest forecast now, for the map, and where all the
    rivers are"""
    try:
        response = JsonResponse({**plumes_json(), "rivers": RIVERS})
    except requests.RequestException:
        return JsonResponse({"error": "The forecast could not be read."}, status=502)
    # The forecast is hourly
    response["Cache-Control"] = "public, max-age=900"
    return response
