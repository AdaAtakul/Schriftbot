// Worker-Hülle für pdf.js: erst die Ergänzungen, dann der eigentliche Worker (Importe laufen in dieser Reihenfolge).
import './polyfill.js';
import '../vendor/pdfjs/pdf.worker.min.mjs';
