/* Publish bar on the dashboard. The same protocol as the editor and Media bars
   (window.aliphEditorApi, editor-api.js): changes() -> { token, changes },
   publish(token) -> 200 { rev } | 409 the draft moved (show the new list, ask again).
   The confirm step sits inside the ink bar. */
(function () {
  "use strict";
  var api = window.aliphEditorApi;
  var $ = function (id) { return document.getElementById(id); };
  var box = $("pubbox"), nEl = $("pub-n"), lEl = $("pub-l"), note = $("pub-note"), btn = $("pub-btn");
  var yes = $("pub-yes"), no = $("pub-no"), msg = $("pub-msg"), list = $("ask-list"), head = $("ask-h");
  var last = null, notice = "";

  var LABEL = { text: "Website text", slots: "Website pictures", gallery: "Media", logos: "Client logos", rings: "Home ring", tech: "Tech solutions" };
  var label = function (s) { return LABEL[s] || (s ? s.charAt(0).toUpperCase() + s.slice(1) : "Other"); };
  var plural = function (n, one, many) { return n + " " + (n === 1 ? one : many); };

  function paint() {
    var n = last ? last.changes.length : 0;
    nEl.textContent = last ? String(n) : "–";
    lEl.textContent = n === 1 ? "draft change" : "draft changes";
    note.textContent = notice || (last && !n ? "Everything is live." : "Nothing is live until you publish.");
    btn.textContent = n ? "Publish " + n : "Publish";
    btn.disabled = !n;
  }
  function refresh() {
    return api.changes().then(function (c) { last = c; paint(); return c; }, function () { notice = "Could not read the changes. Try again."; paint(); });
  }
  function fill(c) {
    var by = {}, order = [];
    c.changes.forEach(function (x) { if (!by[x.section]) { by[x.section] = 0; order.push(x.section); } by[x.section]++; });
    list.textContent = "";
    order.forEach(function (s) {
      var li = document.createElement("li"), sp = document.createElement("span");
      li.append(label(s));
      sp.textContent = plural(by[s], "change", "changes");
      li.append(sp);
      list.append(li);
    });
    head.textContent = "Publish " + plural(c.changes.length, "change", "changes") + " to the live site?";
  }
  function close() {
    box.removeAttribute("data-ask");
    msg.textContent = "";
    msg.removeAttribute("data-kind");
    yes.disabled = no.disabled = false;
    btn.focus();
  }
  function ask(why) {
    return refresh().then(function (c) {
      if (!c) return;
      if (!c.changes.length) { close(); return; }
      fill(c);
      msg.textContent = why || "";
      msg.removeAttribute("data-kind");
      yes.disabled = no.disabled = false;
      box.setAttribute("data-ask", "");
      head.focus();
    });
  }
  yes.addEventListener("click", function () {
    if (!last) return;
    yes.disabled = no.disabled = true;
    msg.textContent = "Working…";
    api.publish(last.token).then(function (r) {
      if (r.status === 200) {
        var done = "Published. The live site is now revision " + r.body.rev + ".";
        close();
        notice = done;
        return refresh().then(function () { notice = done; paint(); });
      }
      if (r.status === 409) return ask("The draft changed while this was open. Here is the list as it is now.");
      msg.textContent = "Not published: " + ((r.body && r.body.error) || r.status);
      msg.setAttribute("data-kind", "error");
      yes.disabled = no.disabled = false;
    }, function () {
      msg.textContent = "Could not reach the server. Try again.";
      msg.setAttribute("data-kind", "error");
      yes.disabled = no.disabled = false;
    });
  });
  no.addEventListener("click", close);
  box.addEventListener("keydown", function (e) { if (e.key === "Escape" && box.hasAttribute("data-ask")) close(); });
  btn.addEventListener("click", function () { notice = ""; ask(); });
  refresh();
  setInterval(function () { if (!document.hidden && !box.hasAttribute("data-ask")) refresh(); }, 4000);
})();
