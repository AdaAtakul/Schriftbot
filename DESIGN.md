---
name: DeineSchrift
colors:
  ink: "#191919"
  muted-graphite: "#6b6b68"
  desk-warm-gray: "#f6f6f4"
  paper-white: "#ffffff"
  field-edge: "#8a8a86"
  placeholder: "#737370"
  border: "rgba(25, 25, 25, 0.09)"
  border-strong: "rgba(25, 25, 25, 0.18)"
  hover-fill: "rgba(25, 25, 25, 0.055)"
  selection-ink-blue: "rgba(43, 89, 195, 0.18)"
  danger: "#c8102e"
  warn: "#a34a00"
  ok: "#1f7a35"
typography:
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', sans-serif"
    fontSize: 1.647rem
    fontWeight: 650
    lineHeight: 1.2
    letterSpacing: -0.02em
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', sans-serif"
    fontSize: 1rem
    fontWeight: 650
    letterSpacing: -0.01em
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', sans-serif"
    fontSize: 0.882rem
    fontWeight: 500
    lineHeight: 1.45
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', sans-serif"
    fontSize: 0.765rem
    fontWeight: 600
rounded:
  sm: 8px
  md: 10px
  lg: 12px
  card: 16px
  pill: 999px
spacing:
  row: 44px
  gutter: 20px
  sidebar: 360px
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper-white}"
    rounded: "{rounded.md}"
    height: 40px
  button-ghost:
    textColor: "{colors.muted-graphite}"
    rounded: "{rounded.sm}"
    height: 44px
  tab-selected:
    backgroundColor: "{colors.hover-fill}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
  property-row:
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    height: 44px
  input:
    backgroundColor: "{colors.paper-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
  brand-mark:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper-white}"
    rounded: "{rounded.sm}"
    size: 28px
---

# Design System: DeineSchrift

## Overview

Die vertraute Anordnung eines Handschrift-Generators, ruhig ausgeführt wie GoodNotes und Notion: links eine weiße Seitenleiste mit Text und Einstellungen, rechts das Blatt auf einem warm-grauen Schreibtisch. Die Handschrift auf dem Blatt ist das einzige Ausdrucksstarke; die Oberfläche darum ist Schwarz-Weiß und tritt zurück. Bewusst verworfen: schwebende Werkzeugleisten über dem Blatt, Farbkapseln, Petrol-Akzent, dunkle Ein-Bildschirm-App wie beim Konkurrenten.

## Colors

### Primary
- **Tinte** (#191919): Text, das Monogramm-Quadrat und die eine gefüllte Hauptaktion je Ansicht („Exportieren“, „Alles ausfüllen“). Auch Auswahl und Fokus, es gibt keine Zweitfarbe.

### Neutral
- **Graphit** (#6b6b68): Beschriftungen der Eigenschaftszeilen, Hinweise, inaktive Reiter (5,3:1 auf Weiß).
- **Schreibtisch** (#f6f6f4): Fläche hinter dem Blatt und hinter Karten.
- **Papierweiß** (#ffffff): Kopfzeile, Seitenleisten, Menüs, Eingabefelder.
- **Feldrand** (#8a8a86): Rand von Eingabefeldern (3,5:1).
- **Hover-Fläche** (rgba 25,25,25 / 5,5 %): gewählter Reiter, offene Zeile, Hover.

### Named Rules
- **Eine Füllung je Ansicht:** Nur die Hauptaktion ist in Tinte gefüllt; alles andere ist Text oder Hover-Fläche.
- **Farbe gehört der Schrift:** Farbig ist nur die Tinte auf dem Blatt (vom Nutzer gewählt) und die Textauswahl (Tintenblau, 18 %).

## Typography

Systemschrift (San Francisco auf Apple-Geräten), 1 rem = 17 px; auf iPad und iPhone folgt die Größe der Systemeinstellung.

### Hierarchy
- **Headline** (650, 1,647 rem, 1,2): Überschrift der Startauswahl „Wie möchtest du starten?“.
- **Title** (650, 1 rem): Name neben dem Monogramm, Kartentitel.
- **Body** (500, 0,882 rem): Reiter, Eigenschaftszeilen, Menüeinträge.
- **Label** (600, 0,765 rem): kleine Feldnamen wie „Text“.

## Layout

Kopfzeile 56 px. Darunter Seitenleiste 360 px (höchstens 40 %) mit 20 px Rand, Blatt rechts mittig auf dem Schreibtisch. Die Einstellungen (Schrift, Papier, Stift, Stil, Weitere Einstellungen) sind ein einziges Element, das in die Seitenleiste des sichtbaren Bereichs wandert. Ihre Fenster öffnen neben der Seitenleiste auf Höhe der Zeile. iPad hochkant: nur Monogramm, Reiter kürzer. Handy (≤ 700 px): Reiter unten, Text oben, Einstellungen als drei Kacheln, Fenster klappen darunter auf.

## Elevation & Depth

Flach mit weichen Schatten statt Rändern: Menüs und Fenster `0 0 0 1px rgba(25,25,25,.06), 0 12px 32px rgba(25,25,25,.12)`; das Blatt liegt mit einem breiten, weichen Schatten auf dem Schreibtisch. Ränder nur an Eingabefeldern und Trennlinien.

## Shapes

Radien 8 px (Zeilen, Reiter, Monogramm), 10 px (Knöpfe), 12 px (Eingabefelder, Menüs), 16 px (Karten der Startauswahl), Kapsel nur für die Blätter-Leiste am Desktop.

## Components

- **Eigenschaftszeile:** Name links in Graphit (96 px), Wert in Tinte, Pfeil rechts; 44 px hoch; offen = Hover-Fläche. Gilt für alle Einstellungen: Schrift, Papier, Stift und Stil (Fenster mit den sechs Vorlagen, kein Regler) sowie unter „Eigene Schrift“ Schrift, Gesichert und Aufnahme; diese klappen darunter auf (`details.prow`), Aktionen darin als schlichte Zeilen ohne Fläche.
- **Reiter:** Text, gewählter Reiter auf Hover-Fläche, die Fläche gleitet in 0,25 s zum neuen Reiter.
- **Menü „Mehr“:** Foto-Handschrift, Einführung, Anleitung, Datenschutz, Impressum, Start neu wählen, KI-Schlüssel, Hell/Dunkel.
- **Monogramm:** „ds“ als ein weißer Strich auf schwarzem 28-px-Quadrat; App-Symbole in `icons/` aus demselben Pfad.

## Do's and Don'ts

- Do: Bereichswechsel sofort, ohne Überblenden.
- Do: Hover nur hinter `@media (hover: hover)`.
- Don't: schwebende Leisten über dem Blatt, zweite Akzentfarbe, Petrol.
- Not canonized (Altlasten, nicht als Regel übernehmen): Zeichen „−“ und „+“ als Zoom-Symbole in der Blätter-Leiste; pulsierender Punkt beim Einlesen von PDFs.
