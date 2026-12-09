# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Hauptsächlich Schülerinnen, Schüler und Studierende. Sie wollen getippten Text als eigene oder echt wirkende Handschrift: Lernzettel, Notizen, ausgefüllte Arbeitsblätter. Meist arbeiten sie am iPad mit Apple Pencil und GoodNotes, oft auch am Handy oder Laptop. Daneben nutzen Erwachsene die App privat für Briefe, Grußkarten und Entschuldigungen (bestätigt als Nebengruppe, nicht als Ziel der Gestaltung).

## Product Purpose

DeineSchrift wandelt getippten Text im Browser in echte Handschrift um: in die eigene, einmal aufgenommene Handschrift oder in eine von 13 mitgelieferten echten Handschriften. Das Ergebnis wird als PDF, PNG oder GoodNotes-Datei mit radierbaren Strichen exportiert. Außerdem lassen sich PDFs und Arbeitsblätter in Handschrift ausfüllen. Erfolg heißt: Wer die Seite öffnet, sieht in Sekunden den eigenen Text als glaubwürdige Handschrift, und wer seine eigene Schrift aufnimmt, schafft das ohne abzubrechen.

## Positioning

Echte Stiftstriche mit mehreren Varianten je Buchstabe, verbundenen Buchstabenpaaren und natürlichen Fehlern (Verschreiben, Korrekturen, Müdigkeit) statt einer Schriftart. Die eigene Handschrift wird im Browser aufgenommen. Arbeitsblätter lassen sich direkt ausfüllen. Direkter Konkurrent ist Schriftbot (Abo 3,99 €/Monat, Konto nötig, eigene Handschrift nur im Abo).

## Operating Context

- Vier Arbeitsbereiche (Reiter): Schreiben, Eigene Schrift, PDF ausfüllen, Foto-Handschrift.
- Eigene Schrift: Aufnahme mit Apple Pencil, Finger oder Maus; Schnellstart (jeder Kleinbuchstabe einmal), Komplett-Aufnahme, Aufnahme als ganzer Text, Scan aus einem GoodNotes-PDF.
- PDF ausfüllen: Schreiblinien antippen, Felder setzen, blau getippten Text ersetzen; KI-Hilfe (Beta) ohne Schlüssel über den eigenen Cloudflare-Worker (Google Gemini Flash mit eigenem Schlüssel im Worker, 20 Anfragen am Tag je Nutzer, Abfrage „ab 18“ wegen Googles Bedingungen).
- Export: PDF (A4, Vektor), PNG 300 dpi, GoodNotes-Datei.
- Installierbar als Web-App (Service Worker), funktioniert offline.

## Capabilities and Constraints

- Statisches HTML/CSS/JavaScript ohne Framework und ohne Build-Schritt; ausgeliefert über einen Cloudflare Worker. Bei jeder Änderung an ausgelieferten Dateien wird `VERSION` in `sw.js` hochgezählt.
- Alle Daten bleiben auf dem Gerät (localStorage/IndexedDB). Keine Claude-API in der App.
- Funktionen dürfen für eine leichtere Seite wegfallen, wenn sie selten genutzt werden. Was genau wegfällt, entscheidet die Inhaberin im Mockup.
- Offen: ob „kostenlos, ohne Konto“ dauerhaft bleibt (Konten mit Google/Apple-Login wurden als Idee genannt); ob die Oberfläche nur Deutsch bleibt.

## Brand Commitments

- Der Name „DeineSchrift“ bleibt. Das Logo wird komplett neu gestaltet; das bisherige Logo ist keine Vorgabe.
- Dezente Werbung soll später möglich sein: nur nicht personalisiert, auf Themen- bzw. Infoseiten oder unter der Seitenleiste, nie im Editor, in der Vorschau, in der Aufnahme oder im Export.
- Unabhängiges Projekt, nicht verbunden mit Schriftbot oder GoodNotes.
- Bewusst gewählt (Dezember 2026): die vertraute Anordnung eines Handschrift-Generators (Seitenleiste mit Text und Einstellungen, Blatt in der Mitte), ohne Gag, auf dem Qualitätsniveau von GoodNotes und Notion.
- Neues Logo: ein Monogramm „ds“, daneben der Name.

## Evidence on Hand

- 13 mitgelieferte echte Handschriften (`schriften/`, Sammlung UJIpenchars2, CC BY 4.0) und eine Beispielschrift (`demo/demo-schrift.json`).
- Infoseiten mit Inhalt: Anleitung/FAQ, Datenschutz, Impressum, Ratgeberseiten (`*.html` im Projektordner), Zusammenfassung in `llms.txt`.
- Keine Nutzerzahlen, Bewertungen, Testimonials oder Presse vorhanden. Nichts davon erfinden.

## Product Principles

1. Der eigene Text als Handschrift ist der Moment, um den es geht: Er muss sofort und groß sichtbar sein.
2. Weniger ist mehr: Was selten gebraucht wird, tritt zurück oder fällt weg.
3. Das iPad mit Stift ist der Hauptfall; Handy und Laptop müssen genauso funktionieren.
4. Glaubwürdigkeit vor Effekt: Die Handschrift soll echt wirken, nicht wie eine Schriftart.
5. Privat und ohne Hürden: kein Zwang zu Konto oder Einrichtung, bevor man etwas sieht.

## Accessibility & Inclusion

Tipp-Ziele mindestens 44 px (bereits umgesetzt). Bedienbar mit Stift, Finger, Maus und Tastatur.
