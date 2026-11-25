/**
 * Allocate an id for a block the operator just added.
 *
 * `crypto.randomUUID` is missing on a page opened over plain HTTP from
 * another machine. `getRandomValues` is present there.
 *
 * @returns A UUID version 4, 36 characters.
 */
export function newObjectId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
