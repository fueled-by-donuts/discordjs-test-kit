import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import starlightLlmsTxt from "starlight-llms-txt";
import starlightTypeDoc, { typeDocSidebarGroup } from "starlight-typedoc";

export default defineConfig({
  // Absolute URLs in llms.txt and the sitemap. The deploy sets SITE_URL to the public address.
  site: process.env.SITE_URL || "http://localhost:4321",
  integrations: [
    starlight({
      title: "discordjs-test-kit",
      description:
        "A fake Discord that a stock discord.js bot logs in to, so a test runs the bot as it ships.",
      components: {
        Head: "./src/components/Head.astro",
        SiteTitle: "./src/components/SiteTitle.astro",
      },
      customCss: [
        "@fontsource-variable/archivo/wght.css",
        "@fontsource-variable/jetbrains-mono",
        "./src/styles/custom.css",
      ],
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/fueled-by-donuts/discordjs-test-kit",
        },
      ],
      plugins: [
        // llms.txt for agents reading the docs on the web: guides first, the API reference last,
        // and llms-small.txt without the reference.
        starlightLlmsTxt({
          promote: [
            "index",
            "quickstart",
            "agents",
            "concepts/the-server",
            "concepts/members",
            "concepts/waiting",
            "concepts/unmodelled-requests",
            "concepts/failed-tests",
            "check-permissions",
            "guides/**",
            "recipes/**",
            "testing-guide",
          ],
          demote: ["api/**"],
          exclude: ["api/**"],
          details:
            "Writing tests for a bot? Install the package and follow the skill it ships at node_modules/discordjs-test-kit/skills/discordjs-test-kit/SKILL.md: the same text as the Testing guide page in these docs.",
          // Collapsing whitespace runs the testing guide's heading into its first paragraph.
          minify: { whitespace: false },
        }),
        // The reference is generated from the kit's public API on every build, so it can't drift.
        starlightTypeDoc({
          entryPoints: ["../src/index.ts"],
          tsconfig: "../tsconfig.build.json",
          sidebar: { label: "API reference", collapsed: true },
          typeDoc: {
            sourceLinkTemplate:
              "https://github.com/fueled-by-donuts/discordjs-test-kit/blob/{gitRevision}/{path}#L{line}",
          },
        }),
      ],
      sidebar: [
        { label: "Quickstart", slug: "quickstart" },
        { label: "Get started with your agent", slug: "agents" },
        {
          label: "Concepts",
          items: [{ autogenerate: { directory: "concepts" } }],
        },
        {
          label: "Guides",
          items: [{ autogenerate: { directory: "guides" } }],
        },
        {
          label: "Recipes",
          items: [{ autogenerate: { directory: "recipes" } }],
        },
        { label: "Check permissions", slug: "check-permissions" },
        { label: "Testing guide", slug: "testing-guide" },
        {
          label: "Reference",
          items: [{ autogenerate: { directory: "reference" } }],
        },
        typeDocSidebarGroup,
        {
          label: "Changelog",
          link: "https://github.com/fueled-by-donuts/discordjs-test-kit/blob/main/CHANGELOG.md",
        },
      ],
    }),
  ],
  // Pages pull their code samples from ../test/docs, outside the site's root.
  vite: { server: { fs: { allow: [".."] } } },
});
