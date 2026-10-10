import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Compass } from "./Compass";
import { YardView } from "./YardView";
import type { YardLayout } from "./types";

const layout: YardLayout = { revision: 1, objects: [] };

describe("Compass", () => {
  it("draws a north control whose needle follows the home camera", () => {
    const html = renderToStaticMarkup(<Compass north={0} onRotate={() => undefined} />);
    expect(html).toContain('aria-label="North"');
    expect(html).toContain('class="compass"');
    expect(html).toContain("rotate(60.0deg)");
    const turned = renderToStaticMarkup(<Compass north={90} onRotate={() => undefined} />);
    expect(turned).not.toContain("rotate(60.0deg)");
  });
});

describe("YardView compass", () => {
  it("shows the compass while editing and leaves it off otherwise", () => {
    const editing = renderToStaticMarkup(
      <YardView
        layout={layout}
        bindings={[]}
        reported={[]}
        levels={[]}
        editing
        onRotateNorth={() => undefined}
      />,
    );
    expect(editing).toContain('aria-label="North"');
    const viewing = renderToStaticMarkup(
      <YardView
        layout={layout}
        bindings={[]}
        reported={[]}
        levels={[]}
        editing={false}
        onRotateNorth={() => undefined}
      />,
    );
    expect(viewing).not.toContain('aria-label="North"');
  });
});
