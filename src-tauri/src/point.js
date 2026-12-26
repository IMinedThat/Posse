// Turns the text document that opened (see PAGE in point.rs) into the layer's
// page, before it is shown. The workspace key leaves the address right away.
if (window === window.top) {
  if (location.hash) {
    sessionStorage.setItem("workspace", location.hash.slice(1));
    history.replaceState(null, "", location.pathname);
  }
  addEventListener("DOMContentLoaded", () => {
    const make = (name, more) =>
      Object.assign(document.createElement(name), more);
    const src = location.pathname;
    document.title = "Point and chat";
    document.head.replaceChildren(
      make("meta", { name: "local-controller", content: "3" }),
      make("link", { rel: "stylesheet", href: src.replace(/js$/, "css") }),
    );
    document.body.replaceChildren(make("div", { id: "root" }));
    document.body.append(make("script", { type: "module", src }));
  });
}
