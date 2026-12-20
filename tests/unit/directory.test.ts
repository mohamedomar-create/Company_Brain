import { describe, expect, it } from "vitest";
import { splitDirectory } from "@/lib/admin/directory";

const rows = [
  { id: "1", name: "مستشفى الصفا", aliases: ["الصفاء"], active: true, location: "المعادي" },
  { id: "2", name: "مستشفى النور", aliases: null, active: false, location: null },
  { id: "3", name: "Dar Al Fouad", aliases: ["دار الفؤاد"], active: true, location: "6 October" },
];

describe("splitDirectory", () => {
  it("keeps archived entries out of the main list", () => {
    const r = splitDirectory(rows, "");
    expect(r.active.map((x) => x.id)).toEqual(["1", "3"]);
    expect(r.archived.map((x) => x.id)).toEqual(["2"]);
  });
  it("finds by alias, place and spelling variants", () => {
    expect(splitDirectory(rows, "الفواد").active.map((x) => x.id)).toEqual(["3"]); // alias, hamza ignored
    expect(splitDirectory(rows, "المعادى").active.map((x) => x.id)).toEqual(["1"]); // place, ya variant
    expect(splitDirectory(rows, "٦ october").active.map((x) => x.id)).toEqual(["3"]); // Arabic digit
    expect(splitDirectory(rows, "النور").archived.map((x) => x.id)).toEqual(["2"]);
    expect(splitDirectory(rows, "zzz")).toEqual({ active: [], archived: [] });
  });
});
