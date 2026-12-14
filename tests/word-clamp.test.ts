import { describe, expect, it } from "vitest";
import { wordTrim } from "@/components/WordClamp";

/** Pretends the box holds `n` characters. */
const room = (n: number) => (s: string) => s.length <= n;

describe("trimming text at a word boundary", () => {
  it("leaves text that fits alone", () => {
    expect(wordTrim("Call plumber", room(20))).toBe("Call plumber");
  });

  it("ends after the last whole word that fits, with an ellipsis", () => {
    const out = wordTrim("Book the car in for its warrant of fitness", room(22));
    expect(out).toBe("Book the car in for…");
    expect(out.length).toBeLessThanOrEqual(22);
  });

  it("never cuts inside a word", () => {
    const text = "Wholegrain sourdough sandwich loaves from the bakery";
    for (let n = 12; n < text.length; n++) {
      const out = wordTrim(text, room(n));
      const kept = out.replace(/…$/, "").split(" ");
      kept.forEach((w, i) => expect(text.split(" ")[i]).toBe(w));
    }
  });

  it("drops a dangling comma or dot before the ellipsis", () => {
    expect(wordTrim("Pick up kids, then the dry cleaning", room(16))).toBe("Pick up kids…");
    expect(wordTrim("Overdue · Fri 18 Dec 3:00 pm", room(12))).toBe("Overdue…");
  });

  it("returns a single word that is too long whole, for the box to clip", () => {
    expect(wordTrim("Supercalifragilistic", room(5))).toBe("Supercalifragilistic");
  });
});
