// Every editing style. To add one: write core/styles/<id>.ts and list it here.
import { meme } from "./meme.ts";
import type { Style } from "./types.ts";

export const STYLES: Style[] = [meme];
export const styleById = (id: string) => STYLES.find((s) => s.id === id);
