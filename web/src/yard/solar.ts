import { useEffect, useState } from "react";

/** Elevation and azimuth of the sun at one instant. */
export interface SolarPosition {
  /** Degrees above the horizon. Negative is below it. */
  elevation: number;
  /** Degrees clockwise from geographic north, in the range 0 up to 360. */
  azimuth: number;
}

/** How often the yard asks for a new solar position. */
export const SOLAR_SAMPLE_MS = 60_000;

/**
 * Elevation and azimuth for a latitude, a longitude, and an instant.
 *
 * This is the NOAA solar calculator: Julian day, equation of time,
 * declination, hour angle, and refraction, at sea level. Azimuth is
 * clockwise from geographic north. The browser clock supplies `at`, so
 * the yard light can move between live snapshots.
 *
 * @param at - Instant. The UTC clock is used, so a time zone on the Date is not required.
 * @param latitude - Degrees north, or null when the site has no coordinates.
 * @param longitude - Degrees east, or null when the site has no coordinates.
 * @returns The two angles, or null when either coordinate is missing.
 */
export function solarPosition(
  at: Date,
  latitude: number | null,
  longitude: number | null,
): SolarPosition | null {
  if (latitude === null || longitude === null) {
    return null;
  }
  const julian = julianDay(at);
  const century = (julian - 2451545.0) / 36525.0;
  const declination = sunDeclination(century);
  const minutes = at.getUTCHours() * 60 + at.getUTCMinutes() + (at.getUTCSeconds() + at.getUTCMilliseconds() / 1000) / 60;
  return azimuthAndElevation(century, minutes, latitude, longitude, declination);
}

/**
 * Solar position for the site, refreshed about once a minute.
 *
 * Missing coordinates stay null, which keeps the daytime rig. The sample
 * is the ease: each reading is the sun at that clock, with no extra tween.
 *
 * @param latitude - Degrees north, or null.
 * @param longitude - Degrees east, or null.
 * @returns The latest position, or null when either coordinate is missing.
 */
export function useSolarPosition(latitude: number | null, longitude: number | null): SolarPosition | null {
  const [position, setPosition] = useState<SolarPosition | null>(() => solarPosition(new Date(), latitude, longitude));
  useEffect(() => {
    const sample = (): void => {
      setPosition(solarPosition(new Date(), latitude, longitude));
    };
    sample();
    const timer = setInterval(sample, SOLAR_SAMPLE_MS);
    return () => {
      clearInterval(timer);
    };
  }, [latitude, longitude]);
  return position;
}

/**
 * Julian day for a UTC instant, including the fraction of the day.
 *
 * @param at - Instant.
 * @returns Days since the Julian epoch.
 */
function julianDay(at: Date): number {
  let year = at.getUTCFullYear();
  let month = at.getUTCMonth() + 1;
  const day =
    at.getUTCDate() +
    (at.getUTCHours() + (at.getUTCMinutes() + (at.getUTCSeconds() + at.getUTCMilliseconds() / 1000) / 60) / 60) / 24;
  if (month <= 2) {
    year -= 1;
    month += 12;
  }
  const century = Math.floor(year / 100);
  const gregorian = 2 - century + Math.floor(century / 4);
  return Math.floor(365.25 * (year + 4716)) + Math.floor(30.6001 * (month + 1)) + day + gregorian - 1524.5;
}

/**
 * Geometric quantities that feed declination and the equation of time.
 *
 * @param century - Julian centuries from J2000.
 * @returns Mean longitude, mean anomaly, eccentricity, and the obliquity correction, in degrees except eccentricity.
 */
function solarOrbit(century: number): { longitude: number; anomaly: number; eccentricity: number; obliquity: number } {
  const longitude = wrap360(280.46646 + century * (36000.76983 + century * 0.0003032));
  const anomaly = 357.52911 + century * (35999.05029 - 0.0001537 * century);
  const eccentricity = 0.016708634 - century * (0.000042037 + 0.0000001267 * century);
  const seconds = 21.448 - century * (46.815 + century * (0.00059 - century * 0.001813));
  const meanObliquity = 23 + (26 + seconds / 60) / 60;
  const omega = 125.04 - 1934.136 * century;
  const obliquity = meanObliquity + 0.00256 * Math.cos(radians(omega));
  return { longitude, anomaly, eccentricity, obliquity };
}

/**
 * Sun declination in degrees.
 *
 * @param century - Julian centuries from J2000.
 * @returns Declination.
 */
function sunDeclination(century: number): number {
  const orbit = solarOrbit(century);
  const omega = 125.04 - 1934.136 * century;
  const centre = equationOfCentre(century, orbit.anomaly);
  const apparent = orbit.longitude + centre - 0.00569 - 0.00478 * Math.sin(radians(omega));
  return degrees(Math.asin(Math.sin(radians(orbit.obliquity)) * Math.sin(radians(apparent))));
}

/**
 * Equation of the centre, in degrees.
 *
 * @param century - Julian centuries from J2000.
 * @param anomaly - Mean anomaly in degrees.
 * @returns The centre correction.
 */
function equationOfCentre(century: number, anomaly: number): number {
  const anomalyRadians = radians(anomaly);
  return (
    Math.sin(anomalyRadians) * (1.914602 - century * (0.004817 + 0.000014 * century)) +
    Math.sin(2 * anomalyRadians) * (0.019993 - 0.000101 * century) +
    Math.sin(3 * anomalyRadians) * 0.000289
  );
}

/**
 * Equation of time in minutes.
 *
 * @param century - Julian centuries from J2000.
 * @returns Minutes to add to mean solar time.
 */
function equationOfTime(century: number): number {
  const orbit = solarOrbit(century);
  const y = Math.tan(radians(orbit.obliquity) / 2);
  const y2 = y * y;
  const longitude = radians(orbit.longitude);
  const anomaly = radians(orbit.anomaly);
  const time =
    y2 * Math.sin(2 * longitude) -
    2 * orbit.eccentricity * Math.sin(anomaly) +
    4 * orbit.eccentricity * y2 * Math.sin(anomaly) * Math.cos(2 * longitude) -
    0.5 * y2 * y2 * Math.sin(4 * longitude) -
    1.25 * orbit.eccentricity * orbit.eccentricity * Math.sin(2 * anomaly);
  return degrees(time) * 4;
}

/**
 * Azimuth and elevation from the NOAA hour-angle formulas.
 *
 * Zone is zero because `minutes` is already UTC. Longitude converts that
 * clock to local solar time.
 *
 * @param century - Julian centuries from J2000.
 * @param minutes - Minutes since 00:00 UTC.
 * @param latitude - Degrees north.
 * @param longitude - Degrees east.
 * @param declination - Sun declination in degrees.
 * @returns Elevation and azimuth.
 */
function azimuthAndElevation(
  century: number,
  minutes: number,
  latitude: number,
  longitude: number,
  declination: number,
): SolarPosition {
  let solarTime = minutes + equationOfTime(century) + 4 * longitude;
  solarTime = ((solarTime % 1440) + 1440) % 1440;
  let hourAngle = solarTime / 4 - 180;
  if (hourAngle < -180) {
    hourAngle += 360;
  }
  const latitudeRadians = radians(latitude);
  const declinationRadians = radians(declination);
  let cosineZenith =
    Math.sin(latitudeRadians) * Math.sin(declinationRadians) +
    Math.cos(latitudeRadians) * Math.cos(declinationRadians) * Math.cos(radians(hourAngle));
  cosineZenith = Math.min(1, Math.max(-1, cosineZenith));
  const zenith = degrees(Math.acos(cosineZenith));
  const azimuthDenominator = Math.cos(latitudeRadians) * Math.sin(radians(zenith));
  let azimuth: number;
  if (Math.abs(azimuthDenominator) > 0.001) {
    let cosineAzimuth =
      (Math.sin(latitudeRadians) * Math.cos(radians(zenith)) - Math.sin(declinationRadians)) / azimuthDenominator;
    cosineAzimuth = Math.min(1, Math.max(-1, cosineAzimuth));
    azimuth = 180 - degrees(Math.acos(cosineAzimuth));
    if (hourAngle > 0) {
      azimuth = -azimuth;
    }
  } else {
    azimuth = latitude > 0 ? 180 : 0;
  }
  if (azimuth < 0) {
    azimuth += 360;
  }
  const geometricElevation = 90 - zenith;
  return { elevation: geometricElevation + refraction(geometricElevation), azimuth: wrap360(azimuth) };
}

/**
 * Atmospheric refraction in degrees for an unrefracted elevation.
 *
 * @param elevation - Geometric elevation in degrees.
 * @returns Degrees to add to that elevation.
 */
function refraction(elevation: number): number {
  if (elevation > 85) {
    return 0;
  }
  const tangent = Math.tan(radians(elevation));
  let arcseconds: number;
  if (elevation > 5) {
    const tangent2 = tangent * tangent;
    arcseconds = 58.1 / tangent - 0.07 / (tangent2 * tangent) + 0.000086 / (tangent2 * tangent2 * tangent);
  } else if (elevation > -0.575) {
    arcseconds = 1735 + elevation * (-518.2 + elevation * (103.4 + elevation * (-12.79 + elevation * 0.711)));
  } else {
    arcseconds = -20.774 / tangent;
  }
  return arcseconds / 3600;
}

/**
 * Wrap degrees into 0 up to 360.
 *
 * @param degreesValue - Any angle in degrees.
 * @returns The wrapped angle.
 */
function wrap360(degreesValue: number): number {
  return ((degreesValue % 360) + 360) % 360;
}

/**
 * Convert degrees to radians.
 *
 * @param degreesValue - Angle in degrees.
 * @returns Radians.
 */
function radians(degreesValue: number): number {
  return (degreesValue * Math.PI) / 180;
}

/**
 * Convert radians to degrees.
 *
 * @param radiansValue - Angle in radians.
 * @returns Degrees.
 */
function degrees(radiansValue: number): number {
  return (radiansValue * 180) / Math.PI;
}
