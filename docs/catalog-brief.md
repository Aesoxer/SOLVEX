# SOLVEX catalog research brief

Goal: a VERIFIED list of real Russian school textbooks (metadata only) as one JSON array file.

Tools: WebSearch (always pass mode "standard"; send several searches in the same turn) and WebFetch. The shell has no internet.

## Hard rules
1. An entry exists only if a page you actually retrieved in this session (search result snippet or fetched page) confirms its title, authors, publisher and grade(s). Memory may suggest what to search for; it is never a source of facts.
2. Any field not confirmed by a retrieved page is null. Never guess year, edition, isbn, series, level. If a page shows only the latest printing year, that is fine as "year".
3. sources = 1-3 URLs of pages you actually retrieved that confirm the entry. Prefer publisher/official pages (prosv.ru, rosuchebnik.ru, drofa, ventana, russkoe-slovo, binom, titul, fpu.edu.ru), then bookstores (labirint.ru, chitai-gorod.ru, ozon.ru, book24.ru). NEVER use sites that host exercise answers (GDZ sites).
4. One entry = one physical book: one grade, or one combined book for several grades, e.g. grades [7, 8, 9].
5. Metadata only: no covers, no textbook text, no exercise lists, no long quotes.
6. Budget: at most 22 tool calls in total. Stop earlier if you have enough. A smaller verified set beats a bigger doubtful one. Target 15-30 entries, covering as many different grades as possible.

## Entry schema (JSON object, ALL keys required)
{
  "id": "unique-ascii-slug-like-makarychev-algebra-7-prosv",
  "title": "Алгебра",
  "subtitle": null,
  "subject": "math|algebra|geometry|russian|literature|english|history|social|geography|biology|physics|chemistry|informatics",
  "grades": [7],
  "authors": ["Макарычев Ю. Н.", "Миндюк Н. Г."],
  "publisher": "Просвещение",
  "series": null,
  "level": null,
  "year": null,
  "edition": null,
  "isbn": null,
  "inFederalList": null,
  "sources": [{"title": "Просвещение - каталог", "url": "https://..."}],
  "notes": null
}
- authors: "Фамилия И. О." in the order the source gives; [] when the source names only a team (say so in notes).
- level: "basic" | "advanced" | "profile" | null. year: integer or null. inFederalList: true only if a retrieved page says the book is in the federal textbook list, otherwise null.
- title: Russian, exactly as printed on the book (English courses keep the course name if the source prints it, and put it in "series").
- history / geography volumes: put the volume or part into "subtitle". Ids must be unique inside your file.

## Output
Create the folder if needed, write the JSON array with the Write tool to the absolute path you are given, then run
python3 -c "import json,sys;d=json.load(open(sys.argv[1]));print(len(d))" <path>
to confirm that it parses. Final reply: at most 100 words: number of entries, grades covered, what you could not verify. Do NOT paste the JSON into the reply.

## Lessons from the first wave (read this)
- WebFetch only opens URLs that a WebSearch result returned (or that a fetched page links on its own site). Search first with a query like `лабиринт Моро Математика 2 класс учебник Просвещение`, then fetch a returned link.
- "title" is the bare name printed on the cover: "Русский язык", "Литература", "Алгебра". NOT the bookstore's long form "Русский язык. 2 класс. Учебник. В 2 частях". Put "Часть 1" or the volume in "subtitle" only when the page makes it a separate book.
- A listing page (a series page, a publisher grade page) that shows several books at once is the cheapest evidence: use it for several entries.
- The files that already exist in data/catalog/ are done: do not duplicate a book (same subject + grade + first author). Do not edit them; write only your own output file.
- Keep all authors the page lists (do not truncate with "и др." unless the page itself does).
