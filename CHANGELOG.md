# Changelog

## v1 (2026-07-08)

- Erste Version: 40-Tage-Curriculum mit Tagesprogramm (Lektion, neue Karten,
  Wiederholungen, Schreiben), 40-Tage-Band auf der Startseite.
- Leitner mit 5 Boxen (Intervalle 0/1/2/5/10) und zwei Richtungen je Karte:
  Produktionsrichtung schaltet ab Box 3 frei, Session-Deckel 150 Reviews.
- Schreibmodus mit Tippfehler-Toleranz und Artikelprüfung (typing.js + Tests).
- Aussprache per Web Speech API (nl-NL vor nl-BE), Tap-to-speak.
- 40 Grammatik-Mikrolektionen, 10 Immersions-Tipps für die Erhaltungsphase.
- Erhaltungsmodus nach Tag 40: Wochenziel (3 Sessions), verdoppelte Intervalle,
  Exkursions-Countdown und Praxis-Schnellzugriff.
- Testmodus, Suche mit Modulfiltern, Statistik (Streak, Boxen, Heatmap),
  Backup/Restore, Onboarding, PWA (offlinefähig, installierbar).
- Inhalt: ca. 1000 Karten Kern + ca. 125 Architektur/Hafen, generiert über
  die Content-Pipeline in `content/` + `tools/build_data.py`, dedupliziert
  und auditiert.
