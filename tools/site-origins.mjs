export const deskOrigin = "http://127.0.0.1:8080";
export const shelfOrigin = "http://localhost:8081";
export const deskNetwork = `${deskOrigin}/trial_desk`;
export const shelfNetwork = `${shelfOrigin}/strategy_shelf`;

export function configuredOrigins(env = process.env) {
  function origin(value, field) {
    const url = URL.parse(value);
    const loopback = url && /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/.test(url.hostname);
    if (!url || !["http:", "https:"].includes(url.protocol) ||
        (url.protocol !== "https:" && !loopback) || ![url.origin, `${url.origin}/`].includes(value)) {
      throw new Error(`${field} must be an HTTPS or loopback HTTP origin.`);
    }
    return url.origin;
  }
  const desk = origin(env.DESK_ORIGIN ?? deskOrigin, "DESK_ORIGIN");
  const shelf = origin(env.SHELF_ORIGIN ?? shelfOrigin, "SHELF_ORIGIN");
  if (desk === shelf) throw new Error("DESK_ORIGIN and SHELF_ORIGIN must be different.");
  return { desk, shelf };
}
