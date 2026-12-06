// Ergänzungen für ältere Browser (iPadOS unter 17.4), die pdf.js 4 voraussetzt. Im Fenster und im PDF-Worker geladen.
if (!Promise.withResolvers) {
  Promise.withResolvers = function () {
    let resolve, reject;
    const promise = new this((ok, fail) => { resolve = ok; reject = fail; });
    return { promise, resolve, reject };
  };
}
