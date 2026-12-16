import { readFileSync, writeFileSync } from "node:fs";
import { parse } from "yaml";

const mode = process.argv[2];
const verify = mode === "--verify";
const disable = mode === "--disable";
const channel = mode === "--verify-channel";
const file = process.argv[verify || disable || channel ? 3 : 2];
if (!file) throw new Error("A desktop configuration file is required.");

if (channel) {
  const feed = parse(readFileSync(file, "utf8"));
  if (feed?.provider !== "generic" || feed.url !== "https://downloads.taskilo.ai/desktop") {
    throw new Error("The packaged update feed does not match the Taskilo download channel.");
  }
} else if (disable) {
  writeFeed(file, null);
} else {
  configureRepositoryFeed();
}

function writeFeed(file, publish) {
  const config = JSON.parse(readFileSync(file, "utf8"));
  if (!config.build?.mac) throw new Error("Expected a desktop build configuration.");
  config.build.publish = publish;
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
}

// The release runner's repository is the authority for the packaged update feed.
function configureRepositoryFeed() {
  const repository = process.env.GITHUB_REPOSITORY ?? "";
  if (!/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new Error("A valid release repository is required.");
  }
  const [owner, repo] = repository.split("/");
  if (repo === "." || repo === "..") throw new Error("A valid release repository is required.");
  if (verify) {
    const feed = parse(readFileSync(file, "utf8"));
    if (feed?.provider !== "github" || feed.owner !== owner || feed.repo !== repo) {
      throw new Error("The packaged update feed does not match the release repository.");
    }
  } else {
    writeFeed(file, [{ provider: "github", owner, repo }]);
  }
}
