import { describe, expect, it } from "vitest";
import { parseDocument } from "yaml";
import { setAtPath } from "@/io/profile/edit";
import { renderEdited } from "@/io/profile/render";

function edit(src: string, fn: (doc: ReturnType<typeof parseDocument>) => void): string {
  const doc = parseDocument(src);
  fn(doc);
  return renderEdited(src, doc);
}

describe("renderEdited", () => {
  it("patches a plain scalar and keeps it plain when safe", () => {
    expect(edit("remote: anywhere   # c\n", (d) => setAtPath(d, ["remote"], "none"))).toBe("remote: none   # c\n");
  });

  it("quotes a plain scalar that would change type", () => {
    expect(edit("a: x\n", (d) => setAtPath(d, ["a"], "true"))).toBe('a: "true"\n');
    expect(edit("a: x\n", (d) => setAtPath(d, ["a"], "a: b"))).toBe('a: "a: b"\n');
  });

  it("keeps single quotes", () => {
    expect(edit("a: 'x'\n", (d) => setAtPath(d, ["a"], "it's"))).toBe("a: 'it''s'\n");
  });

  it("changes a quoted string to a number without quotes", () => {
    expect(edit('a: "0"  # n\n', (d) => setAtPath(d, ["a"], 5))).toBe("a: 5  # n\n");
  });

  it("escapes special characters inside double quotes", () => {
    const out = edit('a: "x"\n', (d) => setAtPath(d, ["a"], 'say "hi"\nnow'));
    expect(parseDocument(out).toJS()).toEqual({ a: 'say "hi"\nnow' });
  });

  it("replaces a flow map and a nested flow value", () => {
    expect(edit("s: { net: 0, gross: 0 } # m\n", (d) => setAtPath(d, ["s", "gross"], 9))).toBe("s: { net: 0, gross: 9 } # m\n");
    expect(edit("p: { a: 1 }\n", (d) => setAtPath(d, ["p"], { a: 1, b: 2 }))).toBe("p: { a: 1, b: 2 }\n");
  });

  it("puts a new top-level key below everything else, which stays byte for byte", () => {
    const src = "# head\na: { k: 1 }     # one\n\n# before b\nb: 2\n# end\n";
    expect(edit(src, (d) => setAtPath(d, ["c", "d"], "x"))).toBe(`${src}\nc:\n  d: "x"\n`);
    expect(edit("a: 1", (d) => setAtPath(d, ["c"], 3))).toBe("a: 1\n\nc: 3\n");
    // together with a change further up
    expect(edit(src, (d) => {
      setAtPath(d, ["b"], 5);
      setAtPath(d, ["c"], 3);
    })).toBe(`${src.replace("b: 2", "b: 5")}\nc: 3\n`);
  });

  it("re-renders only the changed block entry", () => {
    const src = "a: [1, 2]   # keep\nlist:\n  - x\nz: { k: 1 }   # keep too\n";
    const out = edit(src, (d) => (d.get("list") as { add(v: unknown): void }).add("y"));
    expect(out).toBe('a: [1, 2]   # keep\nlist:\n  - x\n  - "y"\nz: { k: 1 }   # keep too\n');
  });

  it("keeps a column-0 comment that follows a block list when an item is removed", () => {
    const src = "list:\n  - x\n  - y\n\n# about z\nz: 1\n";
    const out = edit(src, (d) => (d.get("list") as { delete(i: number): void }).delete(1));
    expect(out).toBe("list:\n  - x\n\n# about z\nz: 1\n");
  });

  it("does not drop a comment inside a multi-line flow list", () => {
    const src = "l: [\n  a, # first\n  b\n]\n";
    const out = edit(src, (d) => setAtPath(d, ["l"], ["a", "b", "c"]));
    expect(parseDocument(out).toJS()).toEqual({ l: ["a", "b", "c"] });
  });
});
