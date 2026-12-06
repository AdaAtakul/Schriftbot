---
version: 1
slug: "index-html"
primary_target: "index.html"
related_targets: []
---

# App-Oberfläche (alle Reiter)

Scope: index.html mit den Reitern Schreiben, Eigene Schrift, PDF ausfüllen und „Mehr“ (Foto-Handschrift). Mode: operate.
Audience: Schüler und Studierende am iPad, Handy oder Laptop. Job: getippten Text als Handschrift sehen und exportieren, eigene Schrift aufnehmen, PDFs ausfüllen.
Constraints: statisches HTML/CSS/JS, alle IDs für js/* bleiben, Tipp-Ziele ≥ 44 px, nichts steril/technisch.
Unresolved: Hinweis „Buchstabe fehlt“ in der Seitenleiste erst, wenn die App fehlende Zeichen dort meldet.

## Direction contract
THESIS: Die vertraute Anordnung eines Handschrift-Generators, auf dem Niveau von GoodNotes und Notion; verweigert wird die schwebende Werkzeugleiste über dem Blatt und das bunte Knopf-Durcheinander.
OWN-WORLD: Schwarz-weiß mit warm-grauem Schreibtisch (#f6f6f4) hinter dem weißen Blatt, Tinte #191919 als einzige Füllfarbe für die eine Hauptaktion je Ansicht, Systemschrift, Eigenschaftszeilen wie in Notion statt Kästen, Monogramm „ds“ auf schwarzem Quadrat.
STORY: Man tippt links, sieht rechts sofort die Handschrift groß, wählt Schrift, Papier, Stift in drei festen Zeilen und exportiert; Seltenes liegt unter „Weitere Einstellungen“ und „Mehr“.
FIRST VIEWPORT: Kopfzeile 56 px (Monogramm + Name links, Reiter als ruhige Text-Tabs, rechts Hilfe und gefülltes „Exportieren“); darunter Seitenleiste 360 px (Textfeld, Vorlage-Link, drei Eigenschaftszeilen, Ordentlich-Regler, Weitere Einstellungen) und rechts das A4-Blatt auf dem Schreibtisch mit kleiner Seitenleiste unten.
FORM: canon (Standard der Kategorie, bewusst gewählt), seed:7234d7c9b4ace538
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
