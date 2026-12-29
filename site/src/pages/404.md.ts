import type { APIRoute } from "astro";
import { markdownIndex } from "../docs-index.mjs";

// What an agent gets for a wrong address (public/_worker.js). People get 404.astro.
export const GET: APIRoute = ({ site }) =>
  new Response(
    `# Page not found\n\nNothing is at this address. These are the pages of the discordjs-test-kit docs:\n\n${markdownIndex(site)}\n`,
  );
