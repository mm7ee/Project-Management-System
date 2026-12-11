import { describe, expect, it } from "vitest";
import { attachKind, fileSize, seesImages } from "../src/data/attachments";

describe("files for the assistant", () => {
  it("knows what can be attached", () => {
    expect(attachKind("shot.png", "image/png")).toBe("image");
    expect(attachKind("photo.JPG", "")).toBe("image");
    expect(attachKind("brs.pdf", "application/pdf")).toBe("document");
    expect(attachKind("plan.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe("document");
    expect(attachKind("costs.xlsx", "")).toBe("document");
    expect(attachKind("notes.txt", "text/plain")).toBe("document");
    expect(attachKind("run.exe", "application/x-msdownload")).toBe(null);
    expect(attachKind("logo.svg", "image/svg+xml")).toBe(null);
  });
  it("knows which models can look at pictures", () => {
    expect(seesImages({ model: "@cf/meta/llama-4-scout-17b-16e-instruct" })).toBe(true);
    expect(seesImages({ model: "anthropic/claude-sonnet-5-5" })).toBe(true);
    expect(seesImages({ model: "@cf/zai-org/glm-4.7-flash" })).toBe(false);
  });
  it("writes sizes people read", () => {
    expect(fileSize(500)).toBe("1 KB");
    expect(fileSize(2.5 * 1024 * 1024)).toBe("2.5 MB");
  });
});
