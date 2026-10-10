/** Body sent to `PUT /api/site`. */
export interface SiteRequest {
  timezone: string;
  latitude: number | null;
  longitude: number | null;
}

/**
 * Build a site write from the settings form.
 *
 * Both coordinate fields empty stores null. One filled field is rejected.
 * Latitude is -90 to 90 and longitude is -180 to 180, inclusive.
 *
 * @param input - Form text.
 * @param input.timezone - IANA name. The server checks the name.
 * @param input.latitude - Degrees, or blank.
 * @param input.longitude - Degrees, or blank.
 * @returns The JSON body, or an error the form can show.
 */
export function siteRequest(input: {
  timezone: string;
  latitude: string;
  longitude: string;
}): SiteRequest | { error: string } {
  const timezone = input.timezone.trim();
  if (timezone === "") {
    return { error: "Enter a time zone, such as Australia/Sydney." };
  }
  const latitudeText = input.latitude.trim();
  const longitudeText = input.longitude.trim();
  if (latitudeText === "" && longitudeText === "") {
    return { timezone, latitude: null, longitude: null };
  }
  if (latitudeText === "" || longitudeText === "") {
    return { error: "Set both latitude and longitude, or leave both empty." };
  }
  const latitude = Number(latitudeText);
  const longitude = Number(longitudeText);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    return { error: "Latitude must be from -90 to 90." };
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return { error: "Longitude must be from -180 to 180." };
  }
  return { timezone, latitude, longitude };
}
