import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PhoneFrame } from "./PhoneFrame";

describe("PhoneFrame", () => {
  it("renders the Now tab and does not render the yard", () => {
    const html = renderToStaticMarkup(
      <PhoneFrame
        page="yard"
        clockLabel="Sunday 06:12"
        onPage={() => undefined}
        onAccount={() => undefined}
      >
        <p>Rows home</p>
      </PhoneFrame>,
    );
    expect(html).toContain("Rows home");
    expect(html).toContain("Now");
    expect(html).toContain("Week");
    expect(html).toContain("Hardware");
    expect(html).toContain('r="2.1"');
    expect(html).toContain("M9 6v3.2L11.2 11");
    expect(html).toContain("M4 13V5h6l4 4v4H4z");
    expect(html).toContain('aria-current="page"');
    expect(html).not.toContain("<canvas");
    expect(html).not.toContain("class=\"yard\"");
  });
});
