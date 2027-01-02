import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { root } from "./run-inner.js";

/**
 * A bot's own project, with the kit installed from what `npm pack` makes, and `test/fixtures/<name>` in it:
 * `<file>.tests.ts` becomes a test file that imports the installed kit.
 */
export function installProject(name: string) {
  const project = mkdtempSync(join(tmpdir(), "kit-project-"));
  const modules = join(project, "node_modules");
  execFileSync("npm", ["pack", "--pack-destination", project], {
    cwd: root,
    stdio: "ignore",
  });
  const tarball = readdirSync(project).find((file) => file.endsWith(".tgz"))!;
  execFileSync("tar", ["-xzf", tarball], { cwd: project });
  mkdirSync(modules);
  cpSync(join(project, "package"), join(modules, "discordjs-test-kit"), {
    recursive: true,
  });
  for (const dependency of ["vitest", "discord.js", "discord-api-types", "ws"])
    symlinkSync(
      join(root, "node_modules", dependency),
      join(modules, dependency),
    );
  writeFileSync(join(project, "package.json"), '{ "type": "module" }');
  const source = join(root, "test/fixtures", name);
  for (const file of readdirSync(source))
    writeFileSync(
      join(project, file.replace(/\.tests\.ts$/, ".test.ts")),
      readFileSync(join(source, file), "utf8").replace(
        "../../../src/index.js",
        "discordjs-test-kit",
      ),
    );
  return {
    project,
    cli: join(modules, "discordjs-test-kit/dist/cli.js"),
    remove: () => rmSync(project, { recursive: true }),
  };
}
