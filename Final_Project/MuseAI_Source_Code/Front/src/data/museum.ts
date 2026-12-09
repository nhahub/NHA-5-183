import { exhibitionCollection } from './collection';
import { halls, placeCollection } from "./gallery";
export { halls, getHall, hallCode } from "./gallery";
export const artifacts = exhibitionCollection;
export const placements = placeCollection(artifacts);
export const populatedHalls = halls.filter(h => h.id !== "lobby" && artifacts.some(a => a.hall === h.id)).sort((a,b) => a.number - b.number);
export const hallCount = (id: string) => artifacts.filter(a => a.hall === id).length;
export const imageCount = artifacts.reduce((total, a) => total + a.images.length, 0);
