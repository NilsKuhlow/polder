# Polder

Niederländisch in 40 Tagen. Eine persönliche Lern-PWA: Tagesplan, Leitner-Karteikarten
in beide Richtungen, Schreibübungen mit Tippfehler-Toleranz, Aussprache per
Sprachsynthese und 40 Grammatik-Mikrolektionen. Dazu ein Architektur- und
Hafenvokabular-Modul für die Exkursion nach Antwerpen, Rotterdam und Amsterdam.

**Live:** https://nilskuhlow.github.io/polder/

## Konzept

- **40-Tage-Sprint:** Jeder Tag hat ein Programm: eine kurze Grammatik-Lektion,
  ca. 28 neue Vokabeln, fällige Wiederholungen (Deckel: 150) und optional
  10 Schreibaufgaben. Drei Puffertage (14, 27, 34) konsolidieren.
- **Leitner mit zwei Richtungen:** 5 Boxen, Intervalle 0/1/2/5/10 Tage.
  Jede Karte wird erst erkannt (NL nach DE). Sitzt sie in Box 3, kommt für
  markierte Karten die Produktionsrichtung (DE nach NL) als eigener Lernzustand dazu.
- **Erhaltungsphase:** Nach Tag 40 keine neuen Karten mehr, Intervalle verdoppelt,
  Wochenziel statt Tagesstreak, ein Immersions-Tipp pro Woche, Countdown zur Exkursion.
- **Schreiben:** Deutsch nach Niederländisch eintippen. Toleranz für Groß-/Kleinschreibung,
  Diakritika (cafe = café), ij/y und kleine Tippfehler (Levenshtein 1 ab 5 Zeichen,
  2 ab 12). Substantive werden mit Artikel abgefragt: fehlender Artikel ist fast richtig,
  falscher Artikel ist falsch.
- **Aussprache:** Antippen niederländischer Wörter spricht sie über die
  Sprachsynthese des Geräts (nl-NL bevorzugt, nl-BE als Ausweich).

## Inhalt

Rund 1000 Karten Kernvokabular (frequenzbasiert, thematisch nach Tagen) plus
ca. 125 Architektur-, Stadt- und Hafenbegriffe, 40 Lektionen, 10 Immersions-Tipps.
Der Inhalt wurde maschinell erzeugt und auditiert (Artikel, Übersetzungen,
Beispielsätze), bleibt aber ohne Gewähr. Quellen der Wahrheit sind Wörterbuch
und Sprachkurs.

## Technik

Vanilla HTML/CSS/JS, kein Build, keine Dependencies. Service Worker
(App-Shell cache-first, Datendateien stale-while-revalidate), installierbar
als PWA. Fortschritt liegt ausschließlich in `localStorage`.

- `app.js` Tagesplan-Engine, Leitner, Views
- `typing.js` Antwortvergleich (pure functions, Tests in `tools/test_typing.html`)
- `tts.js` Sprachsynthese-Wrapper
- `data_core.js`, `data_arch.js`, `lessons.js` generierte Inhalte
- `content/` JSON-Quellen, `tools/build_data.py` merged und validiert sie

Bei Änderungen an der App-Shell die `CACHE`-Konstante in `sw.js` hochzählen.
Inhalts-Patches in `content/*.json` einpflegen, dann `python tools/build_data.py`.

## Entwicklung

```
python -m http.server 7791
```

`?simday=N` simuliert Kurstag N (nur zum Testen), `?action=review|write|browse`
springt direkt in einen Modus.

## Lizenz

Code: MIT (siehe LICENSE). Design-System "Quiet Precision": Nils Kuhlow.
Die Schrift Helvetica Neue LT Std wird nicht mitgeliefert; auf Apple-Geräten
löst der System-Font-Stack nativ auf.
