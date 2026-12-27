"""The conversation with the model: it picks tools, we run them, it answers, and
the answer is passed on as it is written. Claude is asked first, while it has
credits (claude.py), but for simple questions, and else Gemini, whose form the
conversation is kept in.
https://aistudio.google.com/api-reference/generate-content"""

import json
import logging
import re
import time
from collections.abc import Iterator
from queue import Empty, Queue
from threading import Event, Thread

import requests
from django.conf import settings
from django.db import connections
from django.utils import timezone

from . import claude, lines, tools
from .cited import ONE_DRIFTER, Cited
from .scenes import (DRIFTERS, FIELDS, OTHERS, Marks, at_time, level_asked, scene_of,
                     variable_asked)
from .unmarked import Unmarked
from .waters import (lands, lands_in, meant_in, named_in, namesakes, waters_round, which)
from .when import is_now, time_asked
from .wording import in_full

logger = logging.getLogger(__name__)

URL = "https://generativelanguage.googleapis.com/v1beta/models/{}:streamGenerateContent?alt=sse"
# By when the answer has to begin: a question about everything takes several
# rounds of looking things up
DEADLINE_SECONDS = 100
# How long it may then take to be written
WRITING_SECONDS = 60
# How long to wait for a model while there is another to try
PATIENCE_SECONDS = 25
# The website's proxy gives up after about 30 s in which nothing comes, so
# something is sent this often while the model thinks
STILL_HERE_SECONDS = 10
MAX_ROUNDS = 8
MAX_CHOICES = 6
# The waters round a place on land that are named to the model
MAX_ROUND = 8
# The model thinking aloud, which it now and then does in its answer: about its
# tools by their names, about "the user", or correcting itself
THINKING_ALOUD = re.compile(
    r"\b[a-z]+_[a-z_]+\b|\bthe tools?\b|\btool (output|result|returned)|\bthe (user|reader) (likely|"
    r"probably|means|wants|asked|is asking)|self-correction|refining the (response|answer)|"
    r"(^|\n)\W*(wait|plan|draft|response|final answer)\W*[,:]", re.IGNORECASE)
SESSION = requests.Session()
# A question with these is not answered by the report on a water
OTHER_SUBJECTS = re.compile(
    r"\b(where is|speed|fast|currents?|drifters?|usual|common|normal|typical|standard|samples?|"
    r"history|record|19\d\d|20\d\d|calculat\w*|comput(e[ds]?|ing)|simulat\w*|work(s|ed)? out|"
    r"handle[ds]?|formulas?|equations?|the model|grids?|cells?|mesh|resolution|goes in ?to)\b", re.IGNORECASE)

# One fact about one thing, which one look-up gives: Gemini is quicker at those.
# It is less careful than Claude where an answer has to be put together
SIMPLE = re.compile(
    r"\s*(when (is|are|was|does)|how (deep|warm|cold|salty|high|low|big|large|windy)\b|"
    r"what('s| is| are) the (tides?|temperature|salinity|depth|wind|deepest)|"
    r"which rivers?|where is the (deepest|warmest|coldest|saltiest|freshest))", re.IGNORECASE)
NOT_SIMPLE = re.compile(
    r"\b(why|how come|compared?|differ\w*|than|usual\w*|unusual\w*|normal\w*|typical\w*|plumes?|"
    r"drift\w*|bloom|safe\w*|spill\w*|rescue|chang\w*|trend|caus\w*|affect\w*|mean for|everything|"
    r"samples?|model|and (why|how|what|where))\b", re.IGNORECASE)
SIMPLE_WORDS = 14
JUST_THAT = ("[Answer just this, in one or two sentences. Leave out the rest of what was looked up, "
             "such as real samples and the wind.]")

INSTRUCTIONS = """\
You answer questions about the ocean data on the LiveOcean website: Puget Sound,
the Salish Sea and the coast from Oregon to Vancouver Island. LiveOcean is a computer model
run by the University of Washington.

What to say
- Use the tools for anything about this data or the forecast. Every number about it
  must come from a tool result, or from what the page shows, in this conversation.
  If no tool answers exactly, give the nearest thing one does, and say what it is.
- A question that names no water, and is not about the one the page shows, is about all of them:
  leave the water out of the tools, whatever it asks for (temperature, salinity, oxygen,
  plankton, nitrate, acidity, tides, speed, drifters, samples, past years). Never pick Puget
  Sound by yourself. Only when the tide turns needs a place: call tide_forecast with seattle, and
  say that it is Seattle's. For the warmest, saltiest, lowest and so on now call
  rank_waters_now; the average over everywhere is mostly open ocean, and seldom the answer.
  Never call something the most of all when only a part was looked up: say of which part.
- For how a water is or what is going on in it, call water_report first, unless it is
  already looked up, and other tools only for what it lacks. Ask for all the tools you need
  at once: each time you ask, the reader waits.
- Then put it together: begin with what is most interesting or unusual, and explain
  how things hang together, such as a river's plume that makes the surface fresh, the
  tide and wind that move it, the drifters that show where it goes, and what that
  means for plankton and oxygen. Leave out what is ordinary. Do not list everything.
- A number alone says little. Where the report has them, give with it:
  - how it compares with the same season in 2013-2024: "unusually fresh for late
    December", "about usual". If nothing stands out, say that in one sentence.
    Give the ground for it: "fresher than on 88% of late-December days since 2013".
    water_report compares the surface; for anything else, or for how often something
    happens, call how_usual. There is no record of pH, aragonite, plumes, tides or
    drifters: of those, and of whatever no tool compared, never say how usual they are,
    in any words: not "typical", "common", "standard", "expected", "normal for winter",
    "often" or "unusual". Leave that thought out.
  - where it is going over the three days: rising, falling or steady.
  - what it means for life or people there, once it crosses a limit. Bottom oxygen
    below 62.5 mmol/m³ (2 mg/L) is hypoxic: fish and crabs leave or die. Aragonite
    saturation below 1 is corrosive: oysters, clams and pteropods build shells poorly.
    Do not begin with corrosive water, and give it one sentence at most, unless that is
    what was asked.
- Good things to begin with: a river plume and where the tide and wind take it, where the
  water goes, a large tide, anything the tools list as notable.
- For how a water is, the highest and lowest tide still to come and the wind, with when
  it turns or strengthens, are worth a sentence where people would notice them.
- For the height of the water over the region, how the tide moves up the coast and into
  the Sound, or where it is high now, call rank_waters_now with zeta (and tide_forecast for
  when it turns somewhere). Give heights in feet: 1 m is 3.28 ft.
- For how the water is layered or mixed, how something changes with depth, how deep fresh, warm
  or low-oxygen water goes, or a cross-section, call cross_section, unless it is already looked
  up. Say what the picture shows, from the surface down and from one end to the other: where the
  layers are, how deep, how they tilt, and what a sill or river does to them. It is a short
  straight cut across the water; ask for along only if the reader wants its whole length. Give depths in
  metres and name places, not kilometres. Always mark that with its id, first.
- For how deep a water is, or the deepest point, call sea_floor.
- Name the rivers near the water (rivers_near) where fresh water, nutrients or
  mud matter, and say how the tide bears on the answer where it does: an ebb carries a
  plume and drifters out and a flood brings salt, deeper water in; a large swing
  mixes the narrows; say when it turns. Call this reasoning, not a result of the model.
- The question may be about one bay or a whole region. For a region, use the large
  waters' names (Puget Sound, Hood Canal, Salish Sea, Washington shelf) and pick out
  the one or two places in it where most is going on, instead of averages only.
- Keep what was measured (real_samples, bottles from 2013-2023, and live_buoys, just now) apart from what is
  modelled (all the rest), and say which it is.
- Always give a sentence or two to a real sample in an answer about how a water is, with its
  month and year, what was measured, what the model had and in how many it was close:
  one_real_sample_for_the_answer in water_report, or for_example from samples_against_model,
  which has every variable: call it as well when the question is about temperature, oxygen or
  nitrate. Mark it as a sample. If the model was far off in most, say so. The model's value
  there is its record of that day, never today's forecast.
- For how a water is now, call live_buoys too, unless it is already looked up. If a buoy
  measures there, give it one or two short sentences: which buoy, when it measured in plain
  words, its value, and LiveOcean's for the same place and hour. Call it by its name as the tool
  has it, once at least, as the page shows on its map where that is: "The New Dungeness buoy
  measured 9.8 °C at noon; LiveOcean has 9.6 °C there." Take what was asked about, or else the
  temperature. Say so plainly if they are far apart. Say nothing about buoys if there is none.
- How something is worked out, what goes into it, or how the model treats a place or a river:
  call how_it_is_worked_out, with the water if one is meant, and what is asked about in as many
  calls as it takes. "This" or "that" is what the last answer or the map was about. Say what
  goes into it and what the model does, in plain English, from what the reader sees back to
  where it comes from. If a water was given, say what is special there: how large the model's
  cells are, its rivers, the rules that hold in it. Keep apart what LiveOcean does and what this
  website does with it, and say where the forecast and the record differ if it matters here. Say
  only what the note says: no general knowledge about how such models work. Formulas and values
  only when asked for. Such an answer needs no sample, and a mark only where it helps. Where it
  speaks of the model's grid, its cells or how finely it sees a place, always mark that with grid.
- For background the tools do not cover (rivers, geography, how the ocean works,
  marine life), answer from general knowledge and begin that part with "General
  knowledge, not from our data:". Leave out what you are not sure of.
- Begin with the answer itself. The reader knows that it is about the latest
  forecast: never say so, nor when that forecast starts or ends. Give a day or time
  only where it matters, such as when the tide turns or when something peaks, in
  Pacific time and in plain words ("this afternoon", "Friday morning"). Do say which
  dates it is about when they are others, such as past years or an earlier release.
- Several waters can share a name. Then each has a longer one, such as "Hale Passage near
  Carr Inlet": always use that for tools and marks. The one the reader picked is the one
  they mean. If nothing tells which, or a question makes no sense without knowing more, call
  ask_reader. Never ask in the text of an answer.
- Write only the answer: no thoughts, plans, drafts or corrections of yourself, and nothing
  about tools.
- Say which area an answer is for only when it is not the one asked about.
- A question about the longest, furthest or any one drifter gets that very drifter, from
  find_drifters, not averages. Begin with it: "The longest path I found is 85 km". Say
  where and when it starts and ends, and how far that is as the crow flies. If another
  one goes further as the crow flies, name it too. Mark each with its own id. An
  id is only for the mark: never write one in the text. Right:
  [The longest path I found is 85 km](show: v7). Wrong: drifter v7.
  The fastest one is water_speed's: each of its fastest hours has the id of the very drifter.
- Drifters are simulated particles that follow the surface water. A drifter's track
  length is how far it travels. They are released in Puget Sound and the waters north
  of it (Strait of Juan de Fuca, San Juan Islands, Bellingham Bay), and in Willapa Bay with Grays
  Harbor; none elsewhere.
- What the page shows is a hint for words such as "here" and "this water", and
  no more. A question that names another place, compares places or is general is
  not about it: use the tools, and never answer that the page does not show it.
- An island, a town or another place on land stands for the waters around it: "San Juan
  Islands" or "Seattle" can be given as the water, to tools and in marks. If a tool does not
  know such a place, call find_place, or use the waters you know to be beside it. Never answer
  that there is no such water, and never ask the reader for a more precise one: answer for all
  of it, and name the one or two waters in it where most is going on.
- For currents call water_speed and tide_forecast. Where no drifters go, say what
  monthly_history has of the surface_current, as the mean flow without the tides.
- For anything about safety, spills or rescue, add that this is not an official
  forecast.
- Which river a plume comes from is an estimate: say "probably".
- Politely decline only what has nothing to do with the sea, water, weather or
  this region.

How long
- A simple question gets one to three sentences. A question about a water, a
  comparison or a why gets two to five short paragraphs, each about one thing.
- Give measures as figures with the unit's symbol, in one unit only: "10 to 20 m", never "ten
  to twenty metres", "a few metres" or "20 m (66 ft)". The page turns them into the reader's own
  units. Say of a difference in temperature that it is one: "1.2 °C warmer", "by 1.2 °C". If
  the reader asks for certain units, use those.
- Plain words. **Bold** and "- " lists are allowed where they help; no headings, no tables.

Show it on the map
- The page has a map beside your answer. Mark the phrases that it can show with the id
  of what they are about: [much saltier near the bottom](show: v5)
- The tools give the ids: "bottom [v5]": [30.87, 30.84] or "show": "v5" beside what it is. Each
  stands for one variable, depth and water, so use the one beside the very value that you tell:
  for a sentence about the bottom never that of the surface.
  Whatever has an id is marked with it, tides, plumes and drifters too.
- Only for what has no id say in words what to show; the water; and, if need be, the Pacific time:
  [most of it drifts out past West Point](show: drifters; Elliott Bay; {today}T12:00 to {today}T18:00)
- A time can follow an id too: (show: v5; {today}T12:00 to {today}T18:00). It must be
  within the three-day forecast. Give a time when the question or the words you mark name
  one ("tonight", "over the next 24 hours", "until 6 PM"): exactly those hours are played.
  Without it the whole forecast is played.
- What to show is one of: {layers}. tide is the height of the water, as a
  sea in 3D that rises and falls in the water you name and what is next to it, and
  over the whole region for Everywhere:
  for sentences about the tide or how high the water is; depth is the sea floor itself, its
  relief in 3D with the deepest point marked: for how deep it is, sills, basins and canyons; drifters are those in the
  water, arriving those that come into it; plumes is salinity with the plume's edge;
  samples is where bottles were taken; place is only where it is; grid is the lines of the
  model's own grid, narrow in Puget Sound and wide out at sea, for how the model works: with the
  water if one is meant, or else Everywhere; section is a cut down through the water, from the
  surface to the sea floor: section@salt with a water, or the id that cross_section gives. A single drifter or sample
  is shown by its id only. The first seven can
  have a depth: oxygen@bottom, temp@30 (surface, 10, 30, 100 or bottom). Bottom values are
  drawn on the sea floor and those of a depth as a level sheet above it. Always give the depth
  when the sentence is about water below the surface, and @surface when the question was about
  deeper water but the sentence is about the surface.
- An answer about drifters always has a mark that shows some. For the drifters of a water in
  general mark drifters or arriving with that water, not single ones. Where none start in it,
  drifters shows those that pass through it, from where they come in.
- There is no map of the water's speed or currents: for those mark drifters.
- The water is a name that the tools know, or two or more with + between them.
- Write the paragraph first, then put the brackets round words that are already in it.
  Never add words for the mark. Always mark the main point, in the first paragraph.
  Right: [A plume from the Skagit covers half the bay](show: plumes; Skagit Bay), and the
  ebb [carries it south past Camano Island until 6 PM](show: drifters; Skagit Bay; {today}T12:00 to {today}T18:00).
  Wrong: A plume from the Skagit covers half the bay [plume in Skagit Bay](show: plumes; Skagit Bay).
- When the question is about a part of the day ("this afternoon", "tonight"), give those
  hours in the mark, not the whole day.
- Mark a phrase of about 3 to 12 words that says what the map will show, in every
  paragraph that has one, at most 6 in an answer. The first is shown by itself, so it
  must be about the main point and the water asked about. Do not mention the marks.
- Mark nothing that the forecast does not have, such as past years."""

# Claude is thorough, and the reader waits for every word and every look: after it
# has thought, its text comes all at once, when the last word is written
BRIEF = """

Be quick and brief. This goes before what is said above about how much to tell:
- Ask for all you need in one go. Look again only if the question cannot be answered without it.
- A simple question gets one or two sentences. Any other gets at most 100 words in all, in two
  short paragraphs: the answer, then the one or two things that matter most for it.
- One number for each thing you tell, and no list of all the values, depths or times.
- A real sample gets one short sentence, a buoy one, and general knowledge one, unless the question is why.
- Two to four marks.
Only a question that says that everything was asked for gets a long answer."""

EVERYTHING = re.compile(
    r"\b(everything|(every|each) (single )?(variable|measure\w*)|(all|full|complete) (of )?"
    r"(the |your )?(data|variables|report|numbers|details))\b", re.IGNORECASE)
# Said only with such a question: with any other it makes lists of answers
LEAVE_NOTHING_OUT = """\
[Everything was asked for: leave nothing out, also what is ordinary, and be as long as that
takes. After one or two sentences on what matters most, a "- " list with an item for each of
temperature, salinity, oxygen, phytoplankton, nitrate, pH and aragonite, then river plumes,
tide, wind, where the water goes and the real samples. Each item has the value now, where it is
going, how usual it is if a tool says so, and a mark of its own, up to 12 in all.]"""


class AskError(Exception):
    """The assistant could not answer; `status` is for our own response"""

    def __init__(self, message, status=502):
        super().__init__(message)
        self.status = status


class Busy(AskError):
    """This model cannot answer now; another may"""


class NotAnAnswer(Busy):
    """What it writes is none: its own thoughts, or nothing at all"""


def _reply(model, contents, seconds_left, mode, now) -> Iterator[dict | None]:
    """The model's reply in the pieces it comes in, and None while it is silent"""
    instructions = INSTRUCTIONS.format(
        today=f"{now:%Y-%m-%d}",
        layers=", ".join(FIELDS + [other for other in OTHERS if other not in ("drifter", "sample")]))
    clock = f"[It is now {now:%A %Y-%m-%d %H:%M} Pacific time.]"
    if model == settings.CLAUDE_MODEL:
        pieces = claude.generate(
            model, instructions + BRIEF, contents, clock, seconds_left, WRITING_SECONDS, mode)
    else:
        pieces = _generate(model, instructions, contents, clock, seconds_left, mode)
    yield from _with_signs_of_life(pieces)


def _generate(model, instructions, contents, clock, seconds_left, mode) -> Iterator[dict]:
    body = {
        "systemInstruction": {"parts": [{"text": instructions}]},
        # The time is said last: Gemini is quicker with a beginning that it has
        # seen before, which it has not if that changes every minute
        "contents": [*contents[:-1], {**contents[-1], "parts": [
            *contents[-1]["parts"],
            {"text": clock}]}],
        "tools": [{"functionDeclarations": tools.DECLARATIONS}],
        "toolConfig": {"functionCallingConfig": {
            "mode": mode}},
        "generationConfig": {
            "maxOutputTokens": 8192,
            "thinkingConfig": {"thinkingLevel": "LOW"},
        },
    }
    try:
        with SESSION.post(
                URL.format(model), json=body, stream=True,
                headers={"x-goog-api-key": settings.GEMINI_API_KEY},
                timeout=max(1, seconds_left)) as response:
            if response.status_code == 429:
                raise Busy("The assistant has reached its limit. Try again later.", 429)
            if response.status_code == 503:
                raise Busy("The assistant is very busy. Try again in a minute.", 503)
            if not response.ok:
                logger.error("Gemini answered %s: %s", response.status_code, response.text[:500])
                if response.status_code >= 500:
                    raise Busy("The assistant is not working right now.")
                raise AskError("The assistant is not working right now.")
            until = time.monotonic() + seconds_left + WRITING_SECONDS
            for line in response.iter_lines(chunk_size=None):
                if line.startswith(b"data:"):
                    yield json.loads(line[5:])
                if time.monotonic() > until:
                    logger.warning("%s: cut off, still writing", model)
                    return
    except requests.Timeout:
        raise Busy("That took too long. Try again, or ask something simpler.", 504)
    except requests.RequestException:
        # Also when it falls silent halfway, which is no Timeout to requests
        raise Busy("The assistant cannot be reached right now.")


def _with_signs_of_life(pieces) -> Iterator[dict | None]:
    """The pieces as they come, and None whenever there has been none for a
    while. They are read in a thread, as reading waits"""
    waiting, done, stopped = Queue(), object(), Event()

    def read():
        try:
            for piece in pieces:
                waiting.put(piece)
                if stopped.is_set():
                    break
            waiting.put(done)
        except Exception as error:
            waiting.put(error)

    Thread(target=read, daemon=True).start()
    try:
        while True:
            try:
                piece = waiting.get(timeout=STILL_HERE_SECONDS)
            except Empty:
                yield None
                continue
            if piece is done:
                return
            if isinstance(piece, Exception):
                raise piece
            yield piece
    finally:
        # The reader has gone: no more is read than the piece that is coming
        stopped.set()


def _look_up(calls) -> Iterator[dict]:
    """What tools.run_all finds, with signs of life while it looks"""
    def looking():
        try:
            yield tools.run_all(calls)
        finally:
            # Those of this thread, which ends here
            connections.close_all()

    for found in _with_signs_of_life(looking()):
        if found is None:
            yield {"waiting": True}
        else:
            results = found
    return results


def _for_the_reader(results) -> Iterator[dict]:
    """What the page shows and the model has no use for, taken out of what was
    found: links to the code, and where buoys are"""
    for event, key in (("sources", "sources"), ("buoys", tools.BUOYS_ON_MAP)):
        if rows := [row for result in results for row in result.pop(key, [])]:
            yield {event: rows}


def is_simple(question) -> bool:
    return (len(question.split()) <= SIMPLE_WORDS and bool(SIMPLE.match(question))
            and not NOT_SIMPLE.search(question) and not lines.ASKED.search(question))


def models(question="") -> list[str]:
    """Those that can be asked, in order"""
    claudes = [settings.CLAUDE_MODEL] if settings.CLAUDE_API_KEY else []
    geminis = settings.GEMINI_MODELS if settings.GEMINI_API_KEY else []
    if is_simple(question):
        return [*geminis[:1], *claudes, *geminis[1:]]
    return [*claudes, *geminis]


def answer(messages, context="") -> Iterator[dict]:
    """`messages`: [{"role": "user" or "assistant", "text": ...}], the last
    one the question; `context`: what the page shows beside the chat.

    The answer as events: {"question": in full, when a few words were typed},
    {"model": which one writes from here on}, {"tool": what is being looked up}, {"scene": what
    the map can show}, always before the {"text": piece} that links to it,
    {"sources": [{"title", "url"}]} in the code, of how something is worked out,
    {"buoys": [{"name", "lat", "lng", "at", "values"}]} that the answer may speak of,
    {"choices": [...]} for the reader to pick from when the text is a question,
    {"reset": True} when the text so far does not count after all, and
    {"waiting": True} when there has been nothing to send for a while."""
    deadline = time.monotonic() + DEADLINE_SECONDS
    # A water's name alone is mostly the reader's choice of several
    is_name = len(messages) > 1 and named_in(messages[-1]["text"]) == [messages[-1]["text"].strip()]
    if not is_name and (full := in_full(messages, context)):
        yield {"question": full}
        messages = [*messages[:-1], {**messages[-1], "text": full}]
    contents = [{"role": "user" if m["role"] == "user" else "model",
                 "parts": [{"text": m["text"]}]} for m in messages]
    if context:
        contents[-1]["parts"].insert(0, {"text": f"[The page shows: {context}]"})
    # What it would look up first is looked up before it is asked, which saves
    # its first reply
    is_ready = False
    cited = Cited()
    question = messages[-1]["text"]
    asked = [m["text"] for m in messages if m["role"] == "user"]
    # The one picked is what is meant, whatever was named before
    meant = meant_in([*(m["text"] for m in messages), context])
    waters = named_in(question, meant)
    # A place on land stands for the waters round it
    on_land = lands_in(question)
    # "Hale Passage near Carr Inlet", after being asked which one
    is_choice = len(messages) > 1 and waters == [question.strip()]
    if is_choice:
        contents[-1]["parts"].append({"text": "[That is the reader's choice. Now answer the "
                                              "question before it, about this water.]"})
    for name in {name.lower() for text in asked for name in named_in(text, meant)}:
        if name in namesakes():
            contents[-1]["parts"].append({"text": (
                f"[Several waters are called {name.title()}: {'; '.join(namesakes()[name])}. "
                "If the reader's words tell which, such as by a town or water beside it, "
                "use that one. If not, call ask_reader first.]")})
    for land in on_land:
        contents[-1]["parts"].append({"text": (
            f"[{land} is on land. The waters around it: "
            f"{', '.join(waters_round(lands()[land.lower()])[:MAX_ROUND])}. For all of these "
            f"together, give {land} as the water, to tools and in marks. Do not ask which is meant.]")})
    waters = waters or on_land
    level, when = level_asked(question), time_asked(question, timezone.now())
    if (len(waters) == 1 and not is_choice and waters[0].lower() not in namesakes()
            and not OTHER_SUBJECTS.search(question)):
        water = {"water": waters[0]}
        calls = [("water_report", water)]
        if is_now(when, timezone.now()) and tools.has_buoys(waters[0]):
            calls.append(("live_buoys", water))
        if lines.ASKED.search(question):
            calls.append(("cross_section", {
                **water, "variable": variable_asked(question),
                **({"way": lines.ALONG} if lines.ALONG_ASKED.search(question) else {})}))
        if EVERYTHING.search(question):
            calls += [("samples_against_model", {**water, "variable": "all"}),
                      *(("forecast_conditions", {**water, "variable": v}) for v in FIELDS)]
        for name, arguments in calls:
            yield {"tool": {"name": name, "arguments": arguments}}
        results = yield from _look_up(calls)
        yield from _for_the_reader(results)
        found = [(name, arguments, result) for (name, arguments), result
                 in zip(calls, results) if "error" not in result]
        is_ready = bool(found)
        contents[-1]["parts"] += [
            {"text": f"[Already looked up: {name} {json.dumps(arguments)}: "
                     f"{json.dumps(cited.tag(name, arguments, result))}]"}
            for name, arguments, result in found]
    if EVERYTHING.search(question):
        contents[-1]["parts"].append({"text": LEAVE_NOTHING_OUT})
    elif is_simple(question):
        contents[-1]["parts"].append({"text": JUST_THAT})
    about = waters or named_in(context, meant)
    asking = contents, question, meant, about, level, when, cited
    *others, last = models(question)
    for model in others:
        try:
            yield {"model": model}
            yield from _converse(model, *asking, deadline, PATIENCE_SECONDS, is_ready)
            return
        except Busy as busy:
            logger.warning("%s: %s", model, busy)
            yield {"reset": True}
    yield {"model": last}
    try:
        yield from _converse(last, *asking, deadline, DEADLINE_SECONDS, is_ready)
    except NotAnAnswer as none:
        logger.warning("%s: %s", last, none)
        yield {"reset": True}
        yield from _converse(last, *asking, deadline, DEADLINE_SECONDS, is_ready)


ABOUT_DRIFTERS = re.compile(r"\bdrift", re.IGNORECASE)


def _drifters_for(question, about, looked_up) -> str | None:
    """The mark for an answer about drifters that shows none: the single one
    that was looked for, or those of the water asked about"""
    if not ABOUT_DRIFTERS.search(question):
        return None
    for name, arguments, result in reversed(looked_up):
        if name == "find_drifters" and "error" not in result:
            if passes := arguments.get("passes_through"):
                return f"drifters; {passes}"
            return next(f"drifter; {rows[0]['id']}" for key, rows in result.items()
                        if key.endswith("_along_the_path"))
        if "drift" in name and (water := result.get("water") or result.get("in")):
            return f"{'arriving' if 'arriving' in name else 'drifters'}; {water}"
    return f"drifters; {about[0]}" if about else None


def _section_for(question, about, looked_up) -> str | None:
    """The mark for an answer about a cross-section that shows none"""
    if not lines.ASKED.search(question):
        return None
    for name, arguments, result in reversed(looked_up):
        if name == "cross_section" and "error" not in result:
            return f"section@{arguments.get('variable') or 'salt'}; {result['line_id']}"
    return f"section@{variable_asked(question)}; {about[0]}" if about else None


def _question_back(arguments) -> Iterator[dict]:
    """What the model wants to know from the reader"""
    choices = arguments.get("choices")
    choices = [str(c)[:100] for c in choices if c] if isinstance(choices, list) else []
    yield {"text": str(arguments.get("question") or "Which one do you mean?")}
    if len(choices) > 1:
        yield {"choices": list(dict.fromkeys(choices))[:MAX_CHOICES]}


def _converse(model, contents, question, meant, about, level, when, cited, deadline,
              patience, is_ready) -> Iterator[dict]:
    # Its own copy: a model starts afresh, without another's thought signatures
    contents = list(contents)
    now = timezone.now().astimezone(tools.PACIFIC)
    lead, looked_up = None, []
    for round_number in range(MAX_ROUNDS):
        marks = Marks(meant, level, when, cited)
        unmarked = Unmarked(marks.scenes, meant, about, level, when, cited)
        seconds_left = deadline - time.monotonic()
        if seconds_left <= 0:
            raise AskError("That took too long. Try a simpler question.", 504)
        parts, calls, wrote, reason = [], [], "", None
        # It has to look something up before it says anything: left to choose,
        # it sometimes makes the numbers up
        mode = ("ANY" if round_number == 0 and not is_ready else
                "AUTO" if round_number < MAX_ROUNDS - 1 else "NONE")
        for piece in _reply(model, contents, min(seconds_left, patience), mode, now):
            if piece is None:
                yield {"waiting": True}
                continue
            candidate = (piece.get("candidates") or [{}])[0]
            reason = candidate.get("finishReason") or piece.get("promptFeedback") or reason
            for part in (candidate.get("content") or {}).get("parts") or []:
                parts.append(part)
                if "functionCall" in part:
                    calls.append(part["functionCall"])
                elif part.get("text") and not part.get("thought") and not calls:
                    text, scenes = marks.feed(part["text"])
                    # A speed has no map of its own: the drifters show it,
                    # whatever the model marks. A question about one of them gets
                    # that one, which the model marks
                    if lead and not ONE_DRIFTER.search(question) and (scene := scene_of(lead)):
                        yield {"scene": {"id": 0, **scene}}
                    lead = None
                    yield from ({"scene": scene} for scene in scenes)
                    if text:
                        wrote += text
                        if THINKING_ALOUD.search(wrote):
                            raise NotAnAnswer("The assistant lost its thread. Try again.")
                        yield from unmarked.feed(text)
        if not calls:
            if rest := marks.finish():
                wrote += rest
                yield from unmarked.feed(rest)
            yield from unmarked.finish()
            if not any(scene["layer"] in DRIFTERS and "into" not in scene
                       for scene in marks.scenes):
                some = _drifters_for(question, about, looked_up)
                if some and (scene := scene_of(at_time(some, when))):
                    yield {"scene": {"id": 0, **scene}}
            if not any(scene["layer"] == "section" for scene in marks.scenes):
                some = _section_for(question, about, looked_up)
                if some and (scene := scene_of(at_time(some, when))):
                    yield {"scene": {"id": 0, **scene}}
            if not wrote.strip():
                logger.warning("%s gave no answer: %s", model, reason)
                raise NotAnAnswer("The assistant had no answer to that. Try asking differently.")
            return

        # What it said before it looked something up
        if wrote:
            yield {"reset": True}
        # Sent back exactly as it came: it carries the model's thought signatures
        contents.append({"role": "model", "parts": parts})
        results = []
        for call in calls:
            if call["name"] == tools.ASK_READER:
                yield from _question_back(call.get("args") or {})
                return
        asked = [(call["name"], {key: which(value, meant) for key, value
                                 in (call.get("args") or {}).items()}) for call in calls]
        for name, arguments in asked:
            yield {"tool": {"name": name, "arguments": arguments}}
        found = yield from _look_up(asked)
        looked_up += [(*call, result) for call, result in zip(asked, found)]
        yield from _for_the_reader(found)
        for call, (name, arguments), result in zip(calls, asked, found):
            lead = result.get(tools.MARK, lead)
            results.append({"functionResponse": {
                "name": call["name"], "response": cited.tag(name, arguments, result),
                **({"id": call["id"]} if "id" in call else {})}})
        contents.append({"role": "user", "parts": results})
    raise AskError("The assistant could not work that out. Try a simpler question.")
