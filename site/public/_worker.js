// Cloudflare Pages runs this before it serves a page. It answers with a page's Markdown when the
// request asks for it (`Accept: text/markdown`, which Claude Code sends), and sends old and guessed
// addresses to the real page. Static files can't do the first, and _redirects doesn't apply to what
// a worker answers. _routes.json keeps assets out of here: they don't count toward the plan's
// daily requests.

const MOVED = {
  "/concepts/gaps": "/concepts/unmodelled-requests",
  "/concepts/the-world": "/concepts/the-server",
  "/getting-started": "/quickstart",
  "/installation": "/quickstart",
  "/install": "/quickstart",
  "/api": "/api/readme",
};

/** How much the request wants `type`, from 0 to 1. Only counts a type it names. */
function weight(accept, type) {
  for (const part of accept.split(",")) {
    const [name, ...params] = part.split(";").map((s) => s.trim());
    if (name.toLowerCase() !== type) continue;
    const q = params.find((param) => /^q=/i.test(param));
    return q ? Number(q.slice(2)) || 0 : 1;
  }
  return 0;
}

function wantsMarkdown(request) {
  const accept = request.headers.get("Accept") ?? "";
  const markdown = weight(accept, "text/markdown");
  return markdown > 0 && markdown >= weight(accept, "text/html");
}

export default {
  async fetch(request, env) {
    if (request.method !== "GET" && request.method !== "HEAD")
      return env.ASSETS.fetch(request);
    const url = new URL(request.url);
    const [, page, extension] = /^(.*?)\/*(\.[a-z0-9]+)?$/i.exec(url.pathname);
    if (extension && extension !== ".md") return env.ASSETS.fetch(request);

    // "/docs/quickstart" is how many docs sites write it. This one has no /docs.
    const asked = page.replace(/^\/docs(?=\/|$)/, "");
    const real = MOVED[asked] ?? asked;
    if (real !== page) {
      url.pathname = extension ? `${real || "/index"}.md` : `${real}/`;
      return Response.redirect(url, 301);
    }

    const markdown = extension === ".md" || wantsMarkdown(request);
    let response = markdown
      ? await env.ASSETS.fetch(
          new Request(new URL(`${page || "/index"}.md`, url), request),
        )
      : await env.ASSETS.fetch(request);
    if (markdown && response.status === 404) {
      const { body } = await env.ASSETS.fetch(new URL("/404.md", url));
      response = new Response(body, { status: 404 });
    }
    // A copy: a fetched response's headers can't be changed.
    response = new Response(response.body, response);
    if (markdown)
      response.headers.set("Content-Type", "text/markdown; charset=utf-8");
    // Search engines keep the page, not its Markdown copy.
    if (extension) response.headers.set("X-Robots-Tag", "noindex");
    else response.headers.append("Vary", "Accept");
    return response;
  },
};
