import { describe, expect, it } from "vitest";
import { humanSummary } from "../../src/cli/cli.js";
import type { Deliverable } from "../../src/pipeline/events.js";
import { fakeReport } from "../doubles/fake-cli-deps.js";

const deliverable = (tarballPath: string): Deliverable => ({
  tarball: { file: "fake-1.0.0-reanimated.tgz", path: tarballPath, bytes: 10 },
  diff: null,
  summary: { added: [], modified: [], removed: [] },
  packageRoot: "patched/node_modules/fake",
  typesCondition: false,
});

describe("CLI summary of the patched package", () => {
  it("prints the tarball path and the install command", () => {
    const text = humanSummary(fakeReport("pass"), "out/fake-1.0.0", deliverable("out/fake-1.0.0/fake-1.0.0-reanimated.tgz"));
    expect(text).toContain("Patched package: out/fake-1.0.0/fake-1.0.0-reanimated.tgz\n");
    expect(text).toContain("Install it with: npm install out/fake-1.0.0/fake-1.0.0-reanimated.tgz");
  });

  it("marks a failed run as not verified and quotes paths with spaces", () => {
    const text = humanSummary(fakeReport("fail"), "my out", deliverable("my out/fake.tgz"));
    expect(text).toContain("Patched package: my out/fake.tgz (not verified equivalent)");
    expect(text).toContain('npm install "my out/fake.tgz"');
  });

  it("prints nothing about a package when there is no tarball", () => {
    expect(humanSummary(fakeReport("fail"), "out", null)).not.toContain("Patched package");
    expect(humanSummary(fakeReport("pass"), "out")).not.toContain("npm install");
  });
});
