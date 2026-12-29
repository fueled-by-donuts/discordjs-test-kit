import { expect, it } from "vitest";
// @ts-expect-error plain JavaScript, which Cloudflare Pages runs as it is
import worker from "../site/public/_worker.js";

const pages: Record<string, string> = {
  "/": "<h1>Home</h1>",
  "/index.md": "# Home",
  "/quickstart/": "<h1>Quickstart</h1>",
  "/quickstart.md": "# Quickstart",
  "/404.md": "# Page not found",
  "/llms.txt": "index",
};

/** What the docs site answers, with `pages` as the files Cloudflare Pages would serve. */
async function get(path: string, accept = "*/*") {
  const ASSETS = {
    fetch: async (asked: Request | URL) => {
      const { pathname } = new URL(asked instanceof URL ? asked : asked.url);
      const page = pages[pathname];
      return new Response(page ?? "<h1>404</h1>", {
        status: page ? 200 : 404,
      });
    },
  };
  const response: Response = await worker.fetch(
    new Request(`https://docs.test${path}`, { headers: { Accept: accept } }),
    { ASSETS },
  );
  return {
    status: response.status,
    body: await response.text(),
    type: response.headers.get("Content-Type"),
    location: response.headers.get("Location"),
    headers: response.headers,
  };
}

const claudeCode = "text/markdown, text/html, */*";
const chrome =
  "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

it("answers with Markdown when the request asks for it", async () => {
  for (const path of ["/quickstart/", "/quickstart", "/quickstart.md"]) {
    const page = await get(path, claudeCode);
    expect(page).toMatchObject({ status: 200, body: "# Quickstart" });
    expect(page.type).toBe("text/markdown; charset=utf-8");
  }
  expect((await get("/", claudeCode)).body).toBe("# Home");
  expect((await get("/quickstart.md")).body).toBe("# Quickstart");
});

it("answers with the page to a browser, and to whoever prefers HTML", async () => {
  for (const accept of [
    "*/*",
    chrome,
    "text/markdown;q=0",
    "text/html, text/markdown;q=0.5",
  ]) {
    const page = await get("/quickstart/", accept);
    expect(page.body).toBe("<h1>Quickstart</h1>");
    expect(page.headers.get("Vary")).toBe("Accept");
  }
});

it("lists the pages on a wrong address, still as a 404", async () => {
  expect(await get("/nope", claudeCode)).toMatchObject({
    status: 404,
    body: "# Page not found",
  });
  expect(await get("/nope.md")).toMatchObject({
    status: 404,
    body: "# Page not found",
  });
  expect(await get("/nope", chrome)).toMatchObject({
    status: 404,
    body: "<h1>404</h1>",
  });
});

it.each([
  ["/docs", "/"],
  ["/docs/quickstart", "/quickstart/"],
  ["/docs/quickstart.md", "/quickstart.md"],
  ["/docs/getting-started/", "/quickstart/"],
  ["/concepts/gaps/", "/concepts/unmodelled-requests/"],
  ["/concepts/the-world", "/concepts/the-server/"],
  ["/api", "/api/readme/"],
])("redirects %s to %s", async (from, to) => {
  expect(await get(from)).toMatchObject({
    status: 301,
    location: `https://docs.test${to}`,
  });
});

it("leaves other files alone", async () => {
  const file = await get("/llms.txt", claudeCode);
  expect(file.body).toBe("index");
  expect(file.headers.get("Vary")).toBeNull();
});
