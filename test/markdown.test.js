"use strict";
// Tests du rendu Markdown des patchnotes (public/markdown.js, partagé navigateur / Node).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { md } = require("../public/markdown.js");

test("titres, paragraphes, gras, italique, code en ligne", () => {
  assert.equal(md("# Titre\n\nUn **gras** et un *italique* et `code`."),
    "<h3>Titre</h3><p>Un <strong>gras</strong> et un <em>italique</em> et <code>code</code>.</p>");
});

test("listes à puces et numérotées, cases à cocher", () => {
  assert.equal(md("- a\n- b\n\n1. un\n2. deux"), "<ul><li>a</li><li>b</li></ul><ol><li>un</li><li>deux</li></ol>");
  assert.equal(md("- [x] fait\n- [ ] à faire"), "<ul><li>☑ fait</li><li>☐ à faire</li></ul>");
});

test("bloc de code : contenu brut, non interprété", () => {
  assert.equal(md("```js\nconst a = **b** < 2;\n```"), "<pre><code>const a = **b** &lt; 2;</code></pre>");
});

test("citation et séparateur", () => {
  assert.equal(md("> attention\n> ligne 2\n\n---"), "<blockquote><p>attention ligne 2</p></blockquote><hr>");
});

test("liens http(s) seulement", () => {
  assert.equal(md("[doc](https://ex.com/a?b=1&c=2)"), '<p><a href="https://ex.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">doc</a></p>');
  assert.equal(md("[x](javascript:alert(1))"), "<p>[x](javascript:alert(1))</p>");
});

test("sécurité : le HTML saisi est échappé, jamais interprété", () => {
  const out = md('<img src=x onerror=alert(1)>\n\n# <script>alert(1)</script>\n\n[a"b](https://x.com/" onclick="y)');
  assert.ok(!/<img|<script|onclick="/.test(out), out);
  assert.ok(out.includes("&lt;img src=x onerror=alert(1)&gt;"));
});

test("pas de casse sur les identifiants avec tirets bas ni sur les fins de ligne Windows", () => {
  assert.equal(md("nimbus_api_v2\r\nsuite"), "<p>nimbus_api_v2 suite</p>");
});
