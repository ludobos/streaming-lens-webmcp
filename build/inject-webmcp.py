"""Excerpt from the site's page producer (build-pages.py).

The site is static HTML with no bundler: the <script type="module"> tag is injected
into every built page by this producer, never edited page by page. Two details that
cost us a release are encoded here — the module graph lives OUTSIDE /js/ (Cloudflare
Pages concatenates _headers rules instead of overriding them, so the broader
immutable rule always won), and the injector removes the previous tag before adding
its own (a producer that only appends is not idempotent, and it shows on the second
build, not the first).
"""

# WebMCP — surface d'outils pour agents navigateur (document.modelContext).
#
# Le module vit hors de /js/ : la regle de cache /js/* (immutable un an) ne peut
# pas etre surchargee par une regle plus specifique, CF Pages concatene les deux
# valeurs et le navigateur garde la premiere (mesure le 2026-08-28). Sous
# /webmcp/, une seule regle s'applique et le graphe reste revalidable.
# La version du src reste utile comme purge explicite en cas de besoin.
WEBMCP_ENTRY = "/webmcp/entry.js"
WEBMCP_VERSION = "2"
# Chemins historiques a retirer des pages deja construites, sinon la balise
# periMee cohabite avec la nouvelle et le navigateur charge les deux graphes.
WEBMCP_LEGACY_ENTRIES = ("/js/webmcp/entry.js",)


def inject_webmcp_module(soup, body):
    """Injecte (ou re-version) le module d'entrée WebMCP en fin de body."""
    src = f"{WEBMCP_ENTRY}?v={WEBMCP_VERSION}"
    for tag in body.find_all("script", src=True):
        current = tag.get("src", "")
        path = current.split("?")[0]
        if path in WEBMCP_LEGACY_ENTRIES:
            tag.decompose()
            continue
        if path == WEBMCP_ENTRY:
            if current == src:
                return
            tag.decompose()  # version périmée : on remplace
    tag = soup.new_tag("script", src=src)
    tag["type"] = "module"  # les modules sont différés par défaut
    body.append(tag)
