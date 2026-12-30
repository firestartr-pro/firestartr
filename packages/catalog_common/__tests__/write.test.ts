import io from "../src/io";
import * as path from "path";
import * as fs from "fs";
import { fromYaml } from "../src/io/common";

describe("Write entity", () => {
  // Create a tmp directory for test writing
  const tmpPath = path.join("/tmp", "catalog_write_test" + Date.now());

  beforeAll(() => {
    if (!fs.existsSync(tmpPath)) {
      fs.mkdirSync(tmpPath);
    }

    ["components", "groups", "systems", "users"].forEach((folder) => {
      const folderPath = path.join(tmpPath, folder);
      if (!fs.existsSync(folderPath)) {
        fs.mkdirSync(folderPath);
      }
    });
  });

  it("Artifacts can be written and timestamp is added", () => {
    const destinationPath = path.join(tmpPath, "systems", "test.yaml");

    const exampleSystem = {
      apiVersion: "backstage.io/v1alpha1",
      kind: "System",
      metadata: {
        name: "test",
        description: "test system",
        annotations: {
          "fire-starter.dev/uuid:": "8d3babb9-e1f1-4a2c-af93-2a0466d3f76e",
        },
      },
      spec: {
        owner: "example",
        provisioner: { },
      },
    };

    io.writeEntity(exampleSystem, tmpPath);

    const artifactLoaded: any = fromYaml(
      fs.readFileSync(destinationPath).toString()
    );

    expect(fs.existsSync(destinationPath)).toBeTruthy();

    // Check annotation for timestamp exists
    expect(
      artifactLoaded.metadata?.annotations?.["fire-starter.dev/timestamp"]
    ).toBeDefined();
  });
});

describe("Write claim", () => {
  it.each([
    ["OrgSettingsClaim", "orgsettings"],
    ["ComponentClaim", "components"],
    ["GroupClaim", "groups"],
    ["UserClaim", "users"],
    ["OrgWebhookClaim", "orgwebhooks"],
    ["SecretsClaim", "secretss"],
  ])("writes a %s into %s", (kind, folder) => {
    const claimsPath = fs.mkdtempSync(path.join("/tmp", "claim_write_test"));

    try {
      io.writeClaim({ kind, name: "Example" }, claimsPath);

      expect(io.getClaimFolder(kind)).toBe(folder);
      expect(fs.readdirSync(claimsPath)).toEqual([folder]);
      expect(fs.readdirSync(path.join(claimsPath, folder))).toEqual([
        "example.yaml",
      ]);
    } finally {
      fs.rmSync(claimsPath, { recursive: true, force: true });
    }
  });
});
