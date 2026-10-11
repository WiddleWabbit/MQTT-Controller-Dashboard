import type { WeatherName } from "./daylight";

/** One falling stem. */
interface Drop {
  left: number;
  delay: number;
  duration: number;
}

/**
 * Rain, lightning, or mist drawn over the yard.
 *
 * Clear and cloud draw nothing. The live page passes clear. Rain is
 * separate slanted stems. Storm adds heavier stems and an uneven flash.
 * Fog is drifting mist tiles, not a blur.
 *
 * @param props - The weather grade.
 * @returns The overlay, or null.
 */
export function WeatherVeil(props: { weather: WeatherName }) {
  if (props.weather === "clear" || props.weather === "cloud") {
    return null;
  }
  if (props.weather === "fog") {
    return (
      <div className="weather-veil" data-weather="fog">
        {[2, 9, 15].map((seed, index) => (
          <div
            key={seed}
            className="fogbank"
            style={{
              animationDuration: ["32s", "21s", "44s"][index],
              opacity: [0.62, 0.78, 0.5][index],
              top: `${[-18, -6, 4][index]}%`,
            }}
          >
            {[0, 1, 2].map((tile) => (
              <i key={tile} style={{ backgroundImage: fogTile(seed) }} />
            ))}
          </div>
        ))}
      </div>
    );
  }
  const storm = props.weather === "storm";
  return (
    <div className="weather-veil" data-weather={props.weather}>
      {["front", "back"].map((row, index) => (
        <div key={row} className={storm ? `rain ${row} heavy` : `rain ${row}`}>
          {drops(storm, index).map((drop) => (
            <div
              key={`${row}-${drop.left.toFixed(2)}`}
              className="drop"
              style={{
                left: `${drop.left.toFixed(2)}%`,
                animationDelay: `${drop.delay.toFixed(2)}s`,
                animationDuration: `${drop.duration.toFixed(2)}s`,
              }}
            >
              <div
                className="stem"
                style={{
                  animationDelay: `${drop.delay.toFixed(2)}s`,
                  animationDuration: `${drop.duration.toFixed(2)}s`,
                }}
              />
            </div>
          ))}
        </div>
      ))}
      {storm ? <div className="flash" /> : null}
    </div>
  );
}

/**
 * Repeatable 0..1 series for the rain streaks.
 *
 * @param seed - Starting value.
 * @returns The next value from 0 to 1.
 */
function unitRandom(seed: number): () => number {
  let value = seed;
  return () => {
    value = (value * 16807) % 2147483647;
    return (value - 1) / 2147483646;
  };
}

/**
 * Stem positions for one rain row.
 *
 * @param storm - Heavier, faster rain when true.
 * @param index - Front is 0 and back is 1.
 * @returns The drops in that row.
 */
function drops(storm: boolean, index: number): Drop[] {
  const rand = unitRandom((storm ? 11 : 5) + index * 17);
  const span = storm ? 1.25 : 2.15;
  const placed: Drop[] = [];
  let cursor = -6;
  while (cursor < 108) {
    cursor += span * (0.55 + rand() * 0.9);
    const duration = (storm ? 0.34 : 0.52) + rand() * (storm ? 0.22 : 0.38);
    placed.push({ left: cursor, delay: -rand() * duration, duration });
  }
  return placed;
}

/**
 * One mist tile. Overlapping copies hide the tile edge.
 *
 * @param seed - Noise seed.
 * @returns A CSS background image.
 */
function fogTile(seed: number): string {
  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg' width='720' height='420'>" +
    "<filter id='n' x='0' y='0' width='100%' height='100%'>" +
    "<feTurbulence type='fractalNoise' baseFrequency='0.008 0.02' numOctaves='4' seed='" +
    seed +
    "' stitchTiles='stitch'/>" +
    "<feColorMatrix type='matrix' values='0 0 0 0 0.86  0 0 0 0 0.91  0 0 0 0 0.95  0 0 0 1 -0.22'/>" +
    "</filter><rect width='100%' height='100%' filter='url(#n)'/></svg>";
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
