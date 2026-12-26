import { AppError } from "./errors";

/** Delivery areas users can pick. Real coordinates; the first area is the city default. */
export const AREAS: Record<string, Record<string, [number, number]>> = {
  Bengaluru: { "MG Road": [12.9747, 77.6094], Indiranagar: [12.9719, 77.6412], Koramangala: [12.9352, 77.6245], Jayanagar: [12.9308, 77.5838], Malleshwaram: [13.0035, 77.571] },
  Mumbai: { Dadar: [19.0178, 72.8478], "Bandra West": [19.0596, 72.8295], "Andheri East": [19.1136, 72.8697], Powai: [19.1176, 72.906], Kurla: [19.0726, 72.8845] },
  Delhi: { "Connaught Place": [28.6315, 77.2167], "Hauz Khas": [28.5494, 77.2001], "Karol Bagh": [28.6514, 77.1907], "Lajpat Nagar": [28.5677, 77.2433], "Civil Lines": [28.6814, 77.2226] },
  Hyderabad: { Abids: [17.3924, 78.4752], "Banjara Hills": [17.4138, 78.4398], Secunderabad: [17.4399, 78.4983], Ameerpet: [17.4375, 78.4482], Charminar: [17.3616, 78.4747] },
  Chennai: { Egmore: [13.0732, 80.2609], "T. Nagar": [13.0418, 80.2341], Adyar: [13.0012, 80.2565], "Anna Nagar": [13.085, 80.2101], Mylapore: [13.0368, 80.2676] },
  Pune: { Shivajinagar: [18.5308, 73.8475], "Koregaon Park": [18.5362, 73.8939], Kothrud: [18.5074, 73.8077], "Viman Nagar": [18.5679, 73.9143], Swargate: [18.5018, 73.8636] },
};

const CITY_ALIASES: Record<string, string> = { bangalore: "Bengaluru", bombay: "Mumbai", "new delhi": "Delhi", madras: "Chennai" };

export function resolveArea(city: string, area?: string) {
  const wanted = city.trim().toLowerCase();
  const name = CITY_ALIASES[wanted] ?? Object.keys(AREAS).find((c) => c.toLowerCase() === wanted);
  if (!name) throw new AppError("UNKNOWN_CITY", `Twiggy delivers in ${Object.keys(AREAS).join(", ")}.`);
  const areas = AREAS[name]!;
  const areaName = area && areas[area] ? area : Object.keys(areas)[0]!;
  const [lat, lng] = areas[areaName]!;
  return { city: name, area: areaName, lat, lng };
}

type Point = { lat: number; lng: number };

export function distanceKm(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

const ROAD_FACTOR = 1.3; // streets are longer than straight lines
const RIDER_KMPH = 25;

export function travelMinutes(from: Point, to: Point) {
  return Math.max(2, Math.ceil(((distanceKm(from, to) * ROAD_FACTOR) / RIDER_KMPH) * 60));
}
