(function(root) {
  function createPaths(baseHref) {
    if (typeof baseHref !== "string" || !/^\/(?:[A-Za-z0-9_-]+\/)*$/.test(baseHref)) throw new Error("Invalid application base path.");
    function api(path) {
      if (typeof path !== "string" || !path.startsWith("/api/") || /[\\\r\n#]/.test(path)) throw new Error("Invalid API path.");
      const url = new URL(baseHref + path.slice(1), "https://mana-scribe.invalid");
      if (!url.pathname.startsWith(baseHref + "api/")) throw new Error("API path leaves the application.");
      return url.pathname + url.search;
    }
    function asset(name) {
      if (typeof name !== "string" || !/^[a-z0-9-]+\.(?:js|css|jpg|svg|txt)(?:\?v=[a-z0-9-]+)?$/.test(name)) throw new Error("Invalid asset path.");
      return baseHref + name;
    }
    return Object.freeze({ api, asset, baseHref });
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { createPaths };
  else root.ManaScribePaths = createPaths(document.querySelector("#appBase").getAttribute("content"));
})(typeof globalThis !== "undefined" ? globalThis : this);
